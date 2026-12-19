import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { engineToolCatalog } from '../server/project-tools.ts';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { name as sibling, npmOutsidePath, recordNpm, registryFixture, scratchRoot, version } from './package-registry-fixture.mjs';

const name = '@jenzi-fixture/widget', leaf = 'widget-leaf';
const list = 'workspace.list_packages', update = 'workspace.update_package', remove = 'workspace.remove_package';
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function installedApp(t) {
  // The fixture registry tags its first version as latest. A requested range must still win.
  const { requests } = await registryFixture(t, { packages: [
    { name, version: '3.0.0' }, { name, version: '2.1.0' },
    { name, version, dependencies: { [leaf]: version } }, { name: leaf, version },
  ] });
  const { call, profile, scratch, turn } = await actionFixture(t, { scratchRoot });
  const npm = await recordNpm(scratch);
  const { id } = await call('apps.create', { name: 'Package controls', platform: 'react' });
  const deps = join(profile, id, 'deps');
  async function add(pkg) {
    const step = { toolId: 'workspace.add_package', input: { name: pkg, version } };
    const result = await turn([step], id, { onApproval: () => ({ decision: 'approve', selections: [pkg] }) });
    assert.equal(result.approvals, 1);
    assert.equal(toolOutput(result.results[0], step.toolId).version, version);
  }
  await add(name);
  const installed = pkg => readJson(join(deps, 'node_modules', pkg, 'package.json'));
  assert.equal((await installed(name)).version, version);
  assert.equal((await installed(leaf)).version, version);
  const snapshot = async () => ({
    manifest: await readFile(join(deps, 'package.json'), 'utf8'),
    lock: await readFile(join(deps, 'package-lock.json'), 'utf8'),
    widget: await installed(name), leaf: await installed(leaf),
    requests: [...requests], npm: await npm(),
  });
  return { turn, id, deps, installed, add, snapshot, source: () => call('workspace.read_source', { id }) };
}

test('workspace.list_packages reads exact direct app pins without approval or npm', { timeout: 90_000 }, async t => {
  const app = await installedApp(t);
  const before = await app.snapshot();
  const result = await app.turn([{ toolId: list, input: {}, read: true }], app.id);
  assert.equal(result.approvals, 0);
  assert.deepEqual(toolOutput(result.results[0], list).packages, [{ name, version }]);
  assert.deepEqual(await app.snapshot(), before);
  proveTool(t, list, 'workspace');
});

for (const { toolId, input, target } of [
  { toolId: update, input: { name, version: '^2.0.0' }, target: '2.1.0' },
  { toolId: update, input: { name }, target: '3.0.0' },
  { toolId: remove, input: { name } },
]) {
  test(toolId + ' needs one approval and commits only the reviewed change ' + (target ?? 'removal'), { timeout: 150_000 }, async t => {
    const app = await installedApp(t);
    await app.add(sibling);
    const before = await app.snapshot();
    const source = await app.source();
    async function decide(decision) {
      const result = await app.turn([{ toolId, input }], app.id, { onApproval: async card => {
        assert.ok(card.html.includes(name), 'The approval must identify the affected package');
        assert.deepEqual(await app.snapshot(), before, 'No npm or disk changes before the decision');
        return decision;
      } });
      assert.equal(result.approvals, 1, JSON.stringify(result.results));
      return result.results[0];
    }
    const denied = await decide('deny');
    assert.ok(denied.isError || JSON.stringify(denied).includes('denied'));
    assert.deepEqual(await app.snapshot(), before);
    const output = toolOutput(await decide('approve'), toolId);
    assert.equal(output.name, name);
    const pins = { [sibling]: version, ...(target && { [name]: target }) };
    const lock = (await readJson(join(app.deps, 'package-lock.json'))).packages;
    assert.deepEqual((await readJson(join(app.deps, 'package.json'))).dependencies, pins);
    assert.deepEqual(lock[''].dependencies, pins);
    assert.equal((await app.installed(sibling)).version, version);
    if (target) {
      assert.equal(output.version, target);
      assert.equal((await app.installed(name)).version, target);
      assert.equal(lock['node_modules/' + name].version, target);
    }
    for (const obsolete of target ? [leaf] : [leaf, name]) {
      assert.equal(lock['node_modules/' + obsolete], undefined);
      await assert.rejects(stat(join(app.deps, 'node_modules', obsolete)), { code: 'ENOENT' });
    }
    assert.deepEqual(await app.source(), source);
    proveTool(t, toolId, 'workspace');
  });
}

test('Expo Go packages cannot be updated or removed from app chat', { timeout: 90_000 }, async t => {
  const { requests } = await registryFixture(t);
  const { call, profile, scratch, turn } = await actionFixture(t, { scratchRoot });
  const npm = await recordNpm(scratch);
  const { id } = await call('apps.create', { name: 'Shared SDK', platform: 'expo' });
  const sdk = join(profile, 'expo', 'sdk-' + expoDependencies.expo);
  await fakeExpoInstall(sdk, { cli: '' });
  const shared = 'expo-audio';
  const manifest = join(sdk, 'node_modules', shared, 'package.json');
  const before = await readFile(manifest, 'utf8');
  const result = await turn([
    { toolId: update, input: { name: shared, version } },
    { toolId: remove, input: { name: shared } },
  ], id, { onApproval: () => 'deny' });
  assert.equal(result.approvals, 0);
  for (const refused of result.results) {
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused), /Expo SDK|Expo Go/i);
  }
  assert.deepEqual(await npm(), []);
  assert.deepEqual(requests, []);
  assert.equal(await readFile(manifest, 'utf8'), before);
  await assert.rejects(stat(join(profile, id, 'deps')), { code: 'ENOENT' });
});

for (const platform of ['expo', 'react']) {
  test('chat installs reviewed packages into a new ' + platform + ' app from the desktop user toolchain', { timeout: 90_000 }, async t => {
    const pins = [{ name: 'date-fns', version: '4.1.0' }, { name: 'zod', version: '4.1.13' }];
    const { requests } = await registryFixture(t, { packages: pins });
    const f = await actionFixture(t, { scratchRoot });
    const toolId = 'workspace.add_package';
    const { capability: { inputExample } } = engineToolCatalog(true).find(entry => entry.tool === toolId);
    const steps = [
      { toolId: 'apps.create', input: { name: 'Reviewed packages', platform } },
      { toolId, input: inputExample },
    ];
    await npmOutsidePath(f.scratch, async (useDesktopPath, npmCalls) => {
      const outcome = await f.turn(steps, undefined, { onApproval: ({ html }) => {
        for (const { name } of pins) assert.ok(html.includes(name));
        assert.deepEqual(requests, []);
        useDesktopPath();
        return { decision: 'approve', selections: pins.map(({ name }) => name) };
      } });
      const { id } = toolOutput(outcome.results[0], steps[0].toolId);
      assert.equal(outcome.approvals, 1);
      assert.deepEqual(toolOutput(outcome.results[1], toolId).packages, pins);
      assert.deepEqual((await npmCalls()).map(argv => argv[0]), ['install']);
      for (const { name, version } of pins) {
        assert.equal((await readJson(join(f.profile, id, 'deps', 'node_modules', name, 'package.json'))).version, version);
      }
    });
  });
}
