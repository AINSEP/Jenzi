import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { name, registry, registryFixture, scratchRoot, version, withForeignDependency, withSiblingDependency } from './package-registry-fixture.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { expoDependencies } from '../server/starter.ts';

const add = (version = '1.2.3') => ({ toolId: 'workspace.add_package', input: { name, version } });
const main = path => `import {createRoot} from 'react-dom/client'; import label from '${path}'; createRoot(document.getElementById('root')).render(<h1>{label}</h1>);`;

test('approved exact package renders in React Preview', { timeout: 200_000 }, async t => {
  const { requests } = await registryFixture(t);
  const { call, page, profile, send, turn } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Package fixture', platform: 'react' });
  const read = () => call('workspace.read_source', { id });
  const deps = join(profile, id, 'deps');
  await call('workspace.write_files', { id, revision: (await read()).revision,
    files: { 'web/src/main.jsx': "import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>Before package</h1>);" } });
  const before = await read();
  const tab = await page('/workspace?app=' + id + '&tab=preview');
  const preview = tab.frameLocator('iframe[title="React app preview"]');
  await preview.getByRole('heading', { name: 'Before package' }).waitFor();
  const card = tab.frameLocator('iframe[title="Confirm action"]');
  async function decide(button) {
    const result = send(tab, [add()], 'Add the exact package to React Preview');
    await Promise.race([card.getByText(name + '@' + version, { exact: true }).waitFor({ timeout: 45_000 }),
      result.then(({ results }) => assert.fail('Package approval card was not shown: ' + JSON.stringify(results)))]);
    await card.getByText(registry, { exact: true }).waitFor();
    assert.deepEqual(requests, [], 'Nothing should be downloaded before approval');
    await card.getByRole('button', { name: button, exact: true }).click();
    return result;
  }

  await decide('Deny');
  await assert.rejects(stat(deps), { code: 'ENOENT' });
  await assert.rejects(stat(deps + '.tmp'), { code: 'ENOENT' });
  assert.deepEqual(await read(), before);
  assert.deepEqual(requests, []);

  const approved = await decide('Approve');
  toolOutput(approved.results[0], 'workspace.add_package');
  assert.ok(requests.includes('/' + name) && requests.includes('/label.tgz'), JSON.stringify(requests));
  assert.equal(JSON.parse(await readFile(join(deps, 'package.json'), 'utf8')).dependencies[name], version);
  await assert.rejects(stat(join(deps, 'node_modules', name, 'ignored-script-ran')), { code: 'ENOENT' });
  const installed = await read();
  const expected = JSON.parse(before.files['package.json']);
  expected.dependencies[name] = version;
  assert.deepEqual(JSON.parse(installed.files['package.json']), expected);
  assert.deepEqual(installed.files, { ...before.files, 'package.json': installed.files['package.json'] },
    'Only the reviewed dependency manifest may change');
  assert.ok(installed.revision.generation > before.revision.generation);

  const edit = path => ({ toolId: 'workspace.write_files', input: { files: { 'web/src/main.jsx': main(path) } } });
  toolOutput((await turn([edit(name)], id)).results[0], 'workspace.write_files');
  await preview.getByRole('heading', { name: 'Rendered from the local npm fixture' }).waitFor();
  proveTool(t, 'workspace.add_package', 'workspace');
  const built = await read();
  // react-dom is declared by the starter. A private shell dependency remains unavailable.
  const unlisted = (await turn([edit('@jini-ai/platform')], id)).results[0];
  assert.match(JSON.stringify(unlisted), /Unsupported import: @jini-ai\/platform/);
  assert.deepEqual(await read(), built);

  // Ranges and tags are fine (npm resolves them); only non-registry sources are refused.
  const invalid = (await turn([add('git+https://example.com/label.git')], id)).results[0];
  assert.match(JSON.stringify(invalid), /registry version/i);
  // Linked apps can add helpers. Their SDK runtime and starter pins remain protected.
  const app = await call('apps.create', { name: 'linked package fixture', platform: 'linked' });
  const linked = await call('workspace.read_source', { id: app.id });
  const refused = (await turn([{ toolId: 'workspace.add_package', input: { name: 'react', version } }], app.id)).results[0];
  assert.match(JSON.stringify(refused), /comes with the Expo SDK/);
  assert.match(JSON.stringify((await turn([add()], app.id)).results[0]), /approval|denied/i);
  assert.deepEqual(await call('workspace.read_source', { id: app.id }), linked);
  await assert.rejects(stat(join(profile, app.id, 'deps')), { code: 'ENOENT' });
  t.diagnostic('Denial changed nothing. The exact package installed from loopback, scripts stayed off, and the browser rendered it. Unlisted imports and SDK overrides were refused.');
});

test('approved package cannot publish a dependency from another registry host', { timeout: 150_000 }, async t => {
  const { unexpectedRequests } = await registryFixture(t, { foreign: true });
  const { call, page, profile, send } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Foreign dependency fixture', platform: 'react' });
  const read = () => call('workspace.read_source', { id });
  const tab = await page('/workspace?app=' + id + '&tab=code');
  const card = tab.frameLocator('iframe[title="Confirm action"]');
  async function approve(packageName) {
    const result = send(tab, [{ toolId: 'workspace.add_package', input: { name: packageName, version } }], 'Add ' + packageName);
    await Promise.race([card.getByText(packageName + '@' + version, { exact: true }).waitFor({ timeout: 45_000 }),
      result.then(({ results }) => assert.fail('Package approval card was not shown: ' + JSON.stringify(results)))]);
    await card.getByText(registry, { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    return (await result).results[0];
  }
  toolOutput(await approve(name), 'workspace.add_package');
  const deps = join(profile, id, 'deps');
  const live = () => Promise.all(['package.json', 'package-lock.json', 'node_modules/' + name + '/index.js']
    .map(path => readFile(join(deps, path), 'utf8')));
  const before = await live();
  const source = await read();
  const result = await approve(withForeignDependency);
  assert.ok(unexpectedRequests.includes('/foreign.tgz'), 'npm must reach the loopback-only foreign tarball');
  assert.match(JSON.stringify(result), /foreign-leaf.*approved registry|approved registry.*foreign-leaf/i,
    'The agent must receive the rejected lockfile entry and the approved registry policy. Got ' + JSON.stringify(result));
  assert.deepEqual(await live(), before, 'Rejected staging must keep the previous dependency tree');
  await assert.rejects(stat(join(deps, 'node_modules', withForeignDependency)), { code: 'ENOENT' });
  await assert.rejects(stat(deps + '.tmp'), { code: 'ENOENT' });
  assert.deepEqual(await read(), source);
});

test('approval for /approved/ cannot publish a same-origin /other/ tarball', { timeout: 150_000 }, async t => {
  const { requests, approved } = await registryFixture(t, { prefix: true });
  const { call, page, profile, send } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Registry prefix fixture', platform: 'react' });
  const tab = await page('/workspace?app=' + id + '&tab=code');
  const card = tab.frameLocator('iframe[title="Confirm action"]');
  async function install(packageName) {
    const result = send(tab, [{ toolId: 'workspace.add_package', input: { name: packageName, version } }], 'Add ' + packageName);
    await Promise.race([card.getByText(packageName + '@' + version, { exact: true }).waitFor({ timeout: 45_000 }),
      result.then(({ results }) => assert.fail('Package approval card was not shown: ' + JSON.stringify(results)))]);
    await card.getByText(approved, { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    return (await result).results[0];
  }
  const deps = join(profile, id, 'deps');
  const lock = () => readFile(join(deps, 'package-lock.json'), 'utf8');
  toolOutput(await install(name), 'workspace.add_package');
  const before = await lock();
  assert.equal(JSON.parse(before).packages['node_modules/' + name].resolved, approved + 'label.tgz');
  const result = await install(withSiblingDependency);
  assert.ok(requests.includes('/other/sibling-leaf.tgz'), 'npm must reach the loopback fixture tarball');
  assert.match(JSON.stringify(result), /sibling-alias.*approved registry/i,
    'Approval for /approved/ published a dependency from /other/ on the same host');
  assert.equal(await lock(), before);
  await assert.rejects(stat(join(deps, 'node_modules/sibling-alias')), { code: 'ENOENT' });
  await assert.rejects(stat(deps + '.tmp'), { code: 'ENOENT' });
});

const worklets = 'react-native-worklets', library = '@jenzi-fixture/motion', native = '@jenzi-fixture/sdk-native';
const sdkWorklets = '0.13.0';

async function phonePackages(t, { cold = false } = {}) {
  const { requests } = await registryFixture(t, { packages: [
    { name: worklets, version }, { name: worklets, version: sdkWorklets },
    { name: native, version },
    { name: library, version, dependencies: { [worklets]: sdkWorklets, [native]: version } },
  ] });
  const { call, profile, turn } = await actionFixture(t, { scratchRoot });
  if (!cold) {
    const sdk = join(profile, 'expo', 'sdk-' + expoDependencies.expo);
    await fakeExpoInstall(sdk, { cli: '' });
    const modules = join(sdk, 'node_modules');
    const list = join(modules, 'expo', 'bundledNativeModules.json');
    const bundled = JSON.parse(await readFile(list, 'utf8'));
    // A newly listed scoped package must work without updating any Jenzi allowlist.
    for (const [pkg, pin] of [[worklets, sdkWorklets], [native, '1.2.0']]) {
      await mkdir(join(modules, pkg), { recursive: true });
      await writeFile(join(modules, pkg, 'package.json'), JSON.stringify({ name: pkg, version: pin }));
    }
    await writeFile(list, JSON.stringify({ ...bundled, [worklets]: sdkWorklets, [native]: '~1.2.0' }));
  }
  const { id } = await call('apps.create', { name: 'Motion', platform: 'expo' });
  async function request(input, app = id) {
    const step = { toolId: 'workspace.add_package', input };
    const result = await turn([step], app, { onApproval: () => ({ decision: 'approve', selections: [input.name] }) });
    return { approvals: result.approvals, output: toolOutput(result.results[0], step.toolId) };
  }
  return { request, requests, deps: join(profile, id, 'deps'), call, profile };
}

for (const { input, cold, pin } of [
  { input: { name: worklets, version }, cold: true, pin: sdkWorklets },
  { input: { name: native }, cold: false, pin: '1.2.0' },
]) {
  test('Expo Go uses the shared ' + input.name + (cold ? ' before SDK download' : ' from the staged SDK'), { timeout: 90_000 }, async t => {
    const { request, requests, deps } = await phonePackages(t, { cold });
    const { output } = await request(input);
    assert.deepEqual(requests, [], 'A bundled module must never reach npm');
    assert.equal(output.name, input.name);
    assert.equal(output.version, pin);
    await assert.rejects(stat(deps), { code: 'ENOENT' });
  });
}

for (const stale of [false, true]) {
  test('Expo Go keeps transitive SDK copies out of ' + (stale ? 'an upgraded lockfile' : 'a fresh install'), { timeout: 150_000 }, async t => {
    const { request, deps, call, profile } = await phonePackages(t);
    const lock = async () => JSON.parse(await readFile(join(deps, 'package-lock.json'), 'utf8')).packages;
    if (stale) {
      // Generate the legacy manifest and real npm lock in an unrestricted web app. The conflicting
      // pins force npm to install a second Worklets under the library as well as at the root.
      const web = await call('apps.create', { name: 'Legacy fixture', platform: 'react' });
      await request({ name: worklets, version }, web.id);
      await request({ name: library, version }, web.id);
      await rename(join(profile, web.id, 'deps'), deps);
      const before = await lock();
      assert.equal(before['node_modules/' + worklets].version, version);
      assert.equal(before['node_modules/' + library + '/node_modules/' + worklets].version, sdkWorklets);
    }
    const added = stale ? name : library;
    const { approvals, output } = await request({ name: added, version });
    assert.equal(approvals, 1);
    assert.equal(output.version, version);
    const pins = { [library]: version, ...(stale && { [name]: version }) };
    const packages = await lock();
    assert.deepEqual(JSON.parse(await readFile(join(deps, 'package.json'), 'utf8')).dependencies, pins);
    assert.deepEqual(packages[''].dependencies, pins);
    for (const pkg of Object.keys(pins)) {
      assert.equal(packages['node_modules/' + pkg].version, version);
      assert.ok((await stat(join(deps, 'node_modules', pkg, 'index.js'))).isFile());
    }
    for (const pkg of [worklets, native]) {
      assert.deepEqual(Object.keys(packages).filter(path => path.endsWith('node_modules/' + pkg)), []);
      for (const parent of [deps, join(deps, 'node_modules', library)]) {
        await assert.rejects(stat(join(parent, 'node_modules', pkg)), { code: 'ENOENT' });
      }
    }
  });
}
