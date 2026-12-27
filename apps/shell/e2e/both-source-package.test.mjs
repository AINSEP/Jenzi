import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { registryFixture, scratchRoot } from './package-registry-fixture.mjs';

const name = '@jenzi-fixture/notebook';
const versions = ['1.2.3', '1.3.0'];
const manifests = ['package.json', 'mobile/package.json'];
const add = 'workspace.add_package';
const update = 'workspace.update_package';
const remove = 'workspace.remove_package';
const timeout = { timeout: 150_000 };

async function bothApp(t) {
  const { requests } = await registryFixture(t, { packages: versions.map(version => ({ name, version })) });
  const fx = await actionFixture(t, { scratchRoot });
  const { id } = await fx.call('apps.create', { name: 'Two faces', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision: (await read()).revision,
    files: { 'web/src/main.jsx': 'document.getElementById("root").textContent = "Web notebook";\n' } });
  await fx.call('apps.add_face', { id, face: 'mobile' });
  const root = join(fx.profile, id, 'files');
  const deps = join(fx.profile, id, 'deps');
  async function change(toolId, version, pkg = name) {
    const input = { name: pkg, ...(version ? { version } : {}) };
    const { results, approvals } = await fx.turn([{ toolId, input }], id, { onApproval: () => 'deny' });
    assert.equal(approvals, 0);
    return toolOutput(results[0], toolId);
  }
  return { fx, id, root, deps, read, change, requests };
}

test('add, update and remove keep exact install pins in both saved manifests across reopens', timeout, async t => {
  const { root, deps, read, change, fx } = await bothApp(t);
  let previous = await read();
  for (const [tool, request, resolved] of [[add, '~1.2.0', versions[0]], [update, '^1.3.0', versions[1]], [remove]]) {
    const output = await change(tool, request);
    const current = await read();
    for (const path of manifests) {
      const expected = JSON.parse(previous.files[path]);
      if (resolved) {
        assert.equal(output.version, resolved);
        expected.dependencies = { ...expected.dependencies, [name]: resolved };
      } else {
        delete expected.dependencies[name];
        if (!Object.keys(expected.dependencies).length && !JSON.parse(current.files[path]).dependencies) delete expected.dependencies;
      }
      assert.deepEqual(JSON.parse(current.files[path]), expected, path);
      assert.equal(await readFile(join(root, path), 'utf8'), current.files[path], path);
    }
    for (const [path, content] of Object.entries(previous.files)) {
      if (!manifests.includes(path)) assert.equal(current.files[path], content, path);
    }
    assert.notEqual(current.revision.revisionId, previous.revision.revisionId);
    assert.ok(current.revision.generation > previous.revision.generation);
    const installed = join(deps, 'node_modules', name, 'package.json');
    if (resolved) assert.equal(JSON.parse(await readFile(installed, 'utf8')).version, resolved);
    else await assert.rejects(stat(installed), { code: 'ENOENT' });
    previous = current;
  }
  await fx.restartShell();
  assert.deepEqual(await read(), previous);
});

test('a package request cannot overwrite a revision saved after the turn read the app', timeout, async t => {
  const { fx, id, deps, read, requests } = await bothApp(t);
  const initial = await read();
  const victim = await fx.call('apps.create', { name: 'Spare app', platform: 'react' });
  let newer;
  // The delete card pauses the turn so another save can land before the package step.
  const { results: [, failure], approvals } = await fx.turn([{ toolId: 'apps.trash', input: { id: victim.id } },
    { toolId: add, input: { name, version: versions[0] } }], id, {
    onApproval: async () => {
      await fx.call('workspace.write_files', { id, revision: initial.revision, files: { 'core/edited.ts': 'export const value = 7;' } });
      newer = await read();
      return 'deny';
    },
  });
  assert.equal(approvals, 1);
  assert.notEqual(newer.revision.revisionId, initial.revision.revisionId);
  assert.equal(failure.isError, true);
  assert.match(JSON.stringify(failure), /changed|revision/i);
  assert.deepEqual(await read(), newer);
  assert.deepEqual(requests, []);
  await assert.rejects(stat(join(deps, 'package.json')), { code: 'ENOENT' });
});

test('a rejected second manifest restores the previous verified install without a partial source edit', timeout, async t => {
  const { fx, id, root, deps, read, change } = await bothApp(t);
  await change(add, versions[0]);
  const mobile = join(root, 'mobile/package.json');
  const manifest = JSON.parse(await readFile(mobile, 'utf8'));
  await writeFile(mobile, JSON.stringify({ ...manifest, dependencies: 'invalid' }));
  const before = await read();
  const installed = () => Promise.all(['package.json', 'package-lock.json', 'node_modules/' + name + '/package.json']
    .map(path => readFile(join(deps, path), 'utf8')));
  const tree = await installed();
  const { results: [failure], approvals } = await fx.turn([{ toolId: update, input: { name, version: versions[1] } }], id,
    { onApproval: () => 'deny' });
  assert.equal(approvals, 0);
  assert.equal(failure.isError, true);
  assert.match(JSON.stringify(failure), /mobile\/package\.json/);
  assert.deepEqual(await read(), before);
  assert.deepEqual(await installed(), tree);
});

test('Both keeps Expo Go modules on the shared SDK even when an ordinary package is added', timeout, async t => {
  const { deps, read, change, requests } = await bothApp(t);
  const sdk = 'react-native-worklets';
  const before = await read();
  const shared = await change(add, '1.2.3', sdk);
  assert.equal(shared.name, sdk);
  assert.equal(shared.version, '0.13.0');
  assert.deepEqual(requests, []);
  assert.deepEqual(await read(), before);
  await change(add, versions[0]);
  const current = await read();
  for (const path of manifests) {
    const pins = JSON.parse(current.files[path]).dependencies;
    assert.equal(pins?.[name], versions[0]);
    assert.equal(pins?.[sdk], JSON.parse(before.files[path]).dependencies?.[sdk]);
  }
  await assert.rejects(stat(join(deps, 'node_modules', sdk)), { code: 'ENOENT' });
  const lock = JSON.parse(await readFile(join(deps, 'package-lock.json'), 'utf8'));
  assert.ok(!Object.keys(lock.packages).some(path => path.endsWith('node_modules/' + sdk)));
});

test('a Both source ZIP carries both faces and approved packages without profile, Metro or install state', timeout, async t => {
  const { fx, id, root, read, change } = await bothApp(t);
  await change(add, versions[0]);
  const saved = await read();
  await mkdir(join(root, '.git'), { recursive: true });
  await writeFile(join(root, '.git/config'), 'excluded local git state');
  await writeFile(join(root, '.env'), 'TOKEN=fixture-zip-private');
  await fx.call('secrets.save', { name: 'NOTEBOOK_KEY', value: 'fixture-zip-secret' });
  const toolId = 'shipping.download';
  const { results } = await fx.turn([{ toolId, input: {}, read: true }], id);
  const offer = toolOutput(results[0], toolId);
  assert.equal(offer.revision, saved.revision.revisionId);
  const url = new URL(offer.url, fx.url);
  assert.equal(url.origin, fx.url);
  const response = await fetch(url, { headers: { ...fx.sessionHeaders(), origin: fx.url, 'sec-fetch-site': 'same-origin' } });
  assert.equal(response.status, 200);
  const zip = join(fx.scratch, 'complete-source.zip');
  await writeFile(zip, new Uint8Array(await response.arrayBuffer()));
  const extract = async (flag, ...paths) => (await promisify(execFile)('/usr/bin/unzip', [flag, zip, ...paths])).stdout;
  const paths = (await extract('-Z1')).trim().split('\n');
  assert.equal(new Set(paths).size, paths.length);
  for (const path of paths) {
    assert.doesNotMatch(path, /(?:^|\/)(?:\.\.?|\.env|\.git|node_modules|deps|history|app_modules|\.expo|jenzi-phone[^/]*)(?:\/|$)/);
    assert.ok(!path.startsWith('/') && !path.includes('\\'));
  }
  for (const path of ['web/index.html', 'web/src/main.jsx', 'mobile/app.json', 'mobile/index.js', 'mobile/src/App.tsx', 'core/ports.ts']) {
    assert.ok(paths.includes(path), path + ' is missing from the downloaded source');
    assert.equal(await extract('-p', path), saved.files[path], path);
  }
  for (const path of manifests) {
    const manifest = JSON.parse(await extract('-p', path));
    assert.equal(manifest.dependencies[name], versions[0], path);
    assert.deepEqual(manifest, JSON.parse(saved.files[path]));
  }
  const contents = await extract('-p');
  assert.ok(!/fixture-zip-private|fixture-zip-secret|excluded local git state|jenzi-phone-dev/.test(contents));
  assert.ok(!contents.includes(fx.profile));
});
