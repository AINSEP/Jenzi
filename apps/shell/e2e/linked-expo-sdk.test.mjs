import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { mock, test } from 'node:test';
import * as shell from '@jini-ai/platform/shell';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';
import { privateKeys, seedPrivateEnv } from './fixtures/private-env.mjs';

const native = '@fixture/expo-native', pin = '1.4.2';
const starterLock = new URL('../../../examples/linked-task-list/package-lock.json', import.meta.url);
const installs = [];

// Install only what Jenzi actually requested. Expo supplies a new module absent from the starter lock.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shell, async execFileBuffered(command, args, options) {
  if (command !== 'npm' || !['ci', 'install'].includes(args[0])) return shell.execFileBuffered(command, args, options);
  const { cwd } = options;
  const { dependencies } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  assert.ok(args.includes('--ignore-scripts'));
  if (args[0] === 'ci') assert.deepEqual(await readFile(join(cwd, 'package-lock.json')), await readFile(starterLock));
  installs.push({ command: args[0], dependencies, leaked: privateKeys.filter(key => Object.hasOwn(options.env ?? process.env, key)) });
  for (const [name, version] of Object.entries(dependencies)) {
    const dir = join(cwd, 'node_modules', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version }));
    await writeFile(join(dir, 'index.js'), 'module.exports = ' + JSON.stringify(version));
  }
  const expo = join(cwd, 'node_modules/expo');
  await mkdir(join(expo, 'bin'), { recursive: true });
  await writeFile(join(expo, 'bin/cli'), '');
  await writeFile(join(expo, 'metro-config.js'), 'exports.getDefaultConfig = () => ({ resolver: {} });');
  await writeFile(join(expo, 'bundledNativeModules.json'), JSON.stringify({ [native]: pin }));
  return { ok: true, stdout: '', stderr: '' };
} } });

// Run the staged Metro config against the installed files, stopping at the LAN launch boundary.
function lookup(context, name) {
  const ancestors = context.disableHierarchicalLookup ? [] : createRequire(context.originModulePath).resolve.paths(name) ?? [];
  const paths = isAbsolute(name) ? [name] : [...ancestors, ...context.nodeModulesPaths].map(dir => join(dir, name));
  for (const path of paths) {
    const entry = join(path, 'index.js');
    if (existsSync(entry)) return { type: 'sourceFile', filePath: realpathSync(entry) };
  }
  throw new Error('No staged package for ' + name);
}

const resolved = [];
const runtimes = [];
mock.module(new URL('../server/composition/phone-runtime.ts', import.meta.url).href, { namedExports: {
  bindExpoPhoneRuntime: () => async ({ stage, signal, send }) => {
    const { cwd, cli } = await stage({ signal });
    const originModulePath = join(cwd, 'src/App.tsx');
    assert.ok((await readFile(originModulePath, 'utf8')).includes(native));
    const { resolver } = createRequire(originModulePath)(join(cwd, 'metro.config.cjs'));
    for (const os of ['android', 'ios']) {
      const resolve = (name, origin = originModulePath) =>
        (resolver.resolveRequest ?? lookup)({ ...resolver, resolveRequest: lookup, originModulePath: origin }, name, os).filePath;
      resolved.push(resolve(native));
      // The starter still has its own React on disk. Its UI must use the same copy as the phone app.
      const starter = resolve('@jini-ai/ui');
      runtimes.push({ os, cli: realpathSync(cli), starter, appReact: resolve('react'), starterReact: resolve('react', starter) });
    }
    send('exp://192.0.2.10:8081');
  },
} });
const { actionFixture } = await import('./action-fixture.mjs');

async function linkedApp(t) {
  seedPrivateEnv(t);
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Linked phone modules', platform: 'linked' });
  const read = () => f.call('workspace.read_source', { id });
  const path = 'mobile/src/App.tsx';
  const source = await read();
  await f.call('workspace.write_files', { id, revision: source.revision,
    files: { [path]: "import '" + native + "';\n" + source.files[path] } });
  return { ...f, id, read };
}

test('a linked starter install alone keeps Web ready but still requires the phone SDK', { timeout: 90_000 }, async t => {
  const { id, profile, call } = await linkedApp(t);
  await fakeExpoInstall(join(profile, 'expo', 'linked-sdk-' + expoDependencies.expo), { linked: true, cli: '' });
  const view = await call('workspace.preview', { id });
  assert.ok(view.artifact?.webUrl);
  assert.equal(view.needsExpoSdk, true, 'The starter lock does not provide the phone SDK');
  assert.deepEqual(installs, []);
});

test('one linked download and the app’s first phone preview stage the shared Expo Go version for both phone platforms without changing source or starter pins',
  { timeout: 120_000 }, async t => {
    const { id, profile, call, page, read } = await linkedApp(t);
    const before = await read();
    const lock = await readFile(starterLock, 'utf8');
    assert.equal(before.files['package-lock.json'], lock);
    // The download route is for Jenzi's own pages. A page without the preview keeps the phone from starting by itself.
    const tab = await page('/apps');
    const download = action => tab.evaluate(async input => (await fetch('/api/tools/call', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: 'workspace.expo_download', input }) })).json(), { id, action });
    assert.deepEqual(await download('status'), { state: 'needed' });
    assert.deepEqual(installs, []);
    for (let { state } = await download('start'); state !== 'installed'; { state } = await download('status')) {
      assert.equal(state, 'downloading');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(installs.some(row => row.command === 'ci'), 'Preserve the locked starter install');
    assert.ok(!installs.some(row => Object.hasOwn(row.dependencies, native)), 'The download holds the core packages only');
    assert.deepEqual(installs.flatMap(({ command, leaked }) => leaked.map(key => [command, key])), []);
    assert.equal((await call('workspace.preview', { id })).needsExpoSdk, undefined);
    const receipt = await call('workspace.phone_preview', { id });
    assert.equal(receipt.revision, before.revision.revisionId);
    // Opening the phone preview fetched the package the app imports, and made the copy that has it the current one.
    assert.equal(installs.at(-1).dependencies[native], pin, 'Missing Expo Go package at the published SDK pin');
    const copy = await readFile(join(profile, 'expo', 'sdk-' + expoDependencies.expo + '.current'), 'utf8');
    const sdk = join(profile, 'expo', copy, 'node_modules');
    const entry = realpathSync(join(sdk, native, 'index.js'));
    assert.deepEqual(resolved, [entry, entry]);
    const starter = realpathSync(join(profile, 'expo', 'linked-sdk-' + expoDependencies.expo, 'node_modules/@jini-ai/ui/index.js'));
    const react = realpathSync(join(sdk, 'react/index.js'));
    assert.deepEqual(runtimes, ['android', 'ios'].map(os => ({
      os, cli: realpathSync(join(sdk, 'expo/bin/cli')), starter, appReact: react, starterReact: react,
    })));
    // A later partial SDK must be downloaded again, even though the locked starter is still complete.
    const count = installs.length;
    await rm(join(sdk, '@expo/ui', 'package.json'));
    assert.equal((await call('workspace.preview', { id })).needsExpoSdk, true);
    assert.deepEqual(await download('status'), { state: 'needed' });
    assert.equal(installs.length, count);
    assert.equal(await readFile(starterLock, 'utf8'), lock);
    assert.deepEqual(await read(), before);
  });
