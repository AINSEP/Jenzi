import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { name, registryFixture, scratchRoot, version } from './package-registry-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

// Exercise the shell's real phone stage up to the LAN boundary. No Expo subprocess or device.
let inspectPhone;
mock.module(new URL('../server/composition/phone-runtime.ts', import.meta.url).href, { namedExports: {
  bindExpoPhoneRuntime: () => async ({ stage, signal, send }) => {
    const { cwd } = await stage({ signal });
    await inspectPhone(cwd);
    send('exp://192.0.2.10:8081');
  },
} });
const { actionFixture, toolOutput } = await import('./action-fixture.mjs');
const timeout = { timeout: 120_000 };
const label = 'Rendered from the local npm fixture';
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function fixture(t, platform, packages) {
  useFixturePorts(t, '5760-5769');
  const requests = packages && (await registryFixture(t, { packages })).requests;
  const f = await actionFixture(t, { scratchRoot, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Package inputs', platform, phoneStarter: platform === 'expo' });
  const deps = join(f.profile, id, 'deps');
  const read = () => f.call('workspace.read_source', { id });
  const save = async files => f.call('workspace.write_files', { id, revision: (await read()).revision, files });
  async function add(pkg, spec) {
    const step = { toolId: 'workspace.add_package', input: { name: pkg, version: spec } };
    const turn = await f.turn([step], id, { onApproval: () => {
      assert.deepEqual(requests, []);
      return { decision: 'approve', selections: [pkg] };
    } });
    const output = toolOutput(turn.results[0], step.toolId);
    assert.equal(turn.approvals, 1);
    assert.equal(output.name, pkg);
    assert.equal(output.version, version);
    assert.equal((await readJson(join(deps, 'package.json'))).dependencies[pkg], version);
    assert.equal((await readJson(join(deps, 'node_modules', pkg, 'package.json'))).version, version);
  }
  async function phone(inspect) {
    for (const linked of [false, true]) {
      const sdk = join(f.profile, 'expo', (linked ? 'linked-sdk-' : 'sdk-') + expoDependencies.expo);
      await fakeExpoInstall(sdk, { linked, cli: '' });
      await writeFile(join(sdk, 'node_modules/expo/metro-config.js'), 'exports.getDefaultConfig = () => ({ resolver: {} });');
    }
    let calls = 0;
    inspectPhone = async cwd => {
      await inspect(cwd);
      calls++;
    };
    const receipt = await f.call('workspace.phone_preview', { id });
    assert.equal(calls, 1);
    assert.equal(receipt.revision, (await read()).revision.revisionId);
  }
  return { ...f, id, deps, add, read, save, phone };
}

for (const [pkg, spec] of [
  ['JenziLegacy', version],
  [name, Array.from({ length: 18 }, (_, i) => '1.' + i + '.3').join(' || ')],
]) {
  test('npm resolves and React renders ' + (pkg === name ? 'a long valid range' : 'an existing mixed-case name'), timeout, async t => {
    const f = await fixture(t, 'react', pkg === name ? [] : [{ name: pkg, version }]);
    await f.add(pkg, spec);
    await f.save({ 'web/src/main.jsx': `import value from '${pkg}'; document.getElementById('root').textContent = value;` });
    const tab = await f.page('/workspace?app=' + f.id + '&tab=preview');
    await tab.frameLocator('iframe[title="React app preview"]').getByText(label, { exact: true }).waitFor();
  });
}

test('npm installs ordinary required phone peers while the shared SDK still owns React', timeout, async t => {
  const widget = '@jenzi-fixture/widgets';
  const f = await fixture(t, 'expo', [
    { name: widget, version, peerDependencies: { [name]: '^1.0.0', react: expoDependencies.react } },
    { name: 'react', version: expoDependencies.react },
  ]);
  await f.add(widget, version);
  const tree = (await readJson(join(f.deps, 'package-lock.json'))).packages;
  assert.equal(tree['node_modules/' + name]?.version, version, 'A required peer was dropped');
  assert.equal(tree[''].dependencies[name], undefined, 'npm owns the peer, the app did not request it directly');
  assert.deepEqual(Object.keys(tree).filter(path => path.endsWith('node_modules/react')), []);
  const modules = join(f.deps, 'node_modules');
  await assert.rejects(stat(join(modules, 'react')), { code: 'ENOENT' });
  const fromWidget = createRequire(join(modules, widget, 'index.js'));
  assert.equal(fromWidget(name), label);
});

test('a linked app uses one approved helper on both faces without editing its starter pins', timeout, async t => {
  const f = await fixture(t, 'linked', []);
  const before = await f.read();
  await f.add(name, version);
  assert.deepEqual(await f.read(), before);
  const shared = `import value from '${name}';`;
  await f.save({
    'web/src/main.tsx': shared + "document.getElementById('root')!.textContent = value;",
    'mobile/src/App.tsx': shared + "import { Text } from 'react-native'; export default () => <Text>{value}</Text>;",
  });
  const view = await f.call('workspace.preview', { id: f.id });
  assert.ok(view.artifact?.webUrl, view.error);
  const tab = await f.page();
  await tab.goto(view.artifact.webUrl);
  await tab.getByText(label, { exact: true }).waitFor();
  await f.phone(async cwd => {
    const originModulePath = join(cwd, 'src/App.tsx');
    assert.ok((await readFile(originModulePath, 'utf8')).includes(shared));
    const { resolver } = createRequire(originModulePath)(join(cwd, 'metro.config.cjs'));
    const entry = await realpath(join(f.deps, 'node_modules', name, 'index.js'));
    const lookup = (context, pkg) => {
      for (const modules of context.nodeModulesPaths) {
        const req = createRequire(join(modules, 'index.js'));
        try { return { type: 'sourceFile', filePath: req.resolve(join(modules, pkg)) }; }
        catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
      }
      throw new Error('No staged module for ' + pkg);
    };
    for (const os of ['ios', 'android']) {
      const context = { ...resolver, originModulePath, resolveRequest: lookup };
      assert.equal((resolver.resolveRequest ?? lookup)(context, name, os).filePath, entry);
    }
  });
  const after = await f.read();
  for (const path of ['package.json', 'package-lock.json', 'mobile/package.json']) {
    assert.equal(after.files[path], before.files[path], path);
  }
});

// CI checks out full history. 5db0922 is the starter many Web and mobile apps were made from.
test('linked Phone opens an app made with an earlier starter', timeout, async t => {
  const f = await fixture(t, 'linked');
  const earlier = Object.fromEntries(['package.json', 'package-lock.json'].map(path => [path, execFileSync('git',
    ['show', '5db0922:examples/linked-task-list/' + path], { cwd: import.meta.dirname, encoding: 'utf8' })]));
  for (const [path, content] of Object.entries(earlier)) await writeFile(join(f.profile, f.id, 'files', path), content);
  await f.phone(async cwd => assert.equal(await readFile(join(cwd, '../package.json'), 'utf8'), earlier['package.json']));
});

test('linked Phone stages standalone screens without a Board title rule', timeout, async t => {
  const f = await fixture(t, 'linked');
  const standalone = "export const greeting = 'Ready';";
  // Editor saves intentionally leave Web unbuilt. A Web failure must not mask the phone-specific guard.
  for (const [path, content] of Object.entries({
    'web/src/main.tsx': "document.body.textContent = 'Ready';",
    'mobile/src/App.tsx': "import { Text } from 'react-native'; import { greeting } from '../../core/logic'; export default () => <Text>{greeting}</Text>;",
    'core/logic.ts': standalone,
  })) await f.call('workspace.save_file', { id: f.id, revision: (await f.read()).revision, path, content });
  await f.phone(async cwd => assert.equal(await readFile(join(cwd, '../core/logic.ts'), 'utf8'), standalone));
});
