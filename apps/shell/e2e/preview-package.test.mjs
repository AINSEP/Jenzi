import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-job2');
const registryPort = Number(process.env.JENZI_PORT_RANGE?.split('-').at(-1) ?? 5459);
const registry = 'http://127.0.0.1:' + registryPort;
const foreignRegistry = 'http://127.0.0.1:' + (registryPort - 1);
const name = '@jenzi-fixture/label', version = '1.2.3';
const withSiblingDependency = '@jenzi-fixture/with-sibling-dependency';
const withForeignDependency = '@jenzi-fixture/with-foreign-dependency';
const add = (version = '1.2.3') => ({ toolId: 'workspace.add_package', input: { name, version } });
const main = path => `import {createRoot} from 'react-dom/client'; import label from '${path}'; createRoot(document.getElementById('root')).render(<h1>{label}</h1>);`;

async function registryFixture(t, { foreign = false, prefix = false } = {}) {
  const approved = registry + (prefix ? '/approved/' : '/');
  await mkdir(scratchRoot, { recursive: true });
  const work = await mkdtemp(join(scratchRoot, 'registry-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const pkg = join(work, 'package');
  await mkdir(pkg);
  await writeFile(join(pkg, 'index.js'), "module.exports = 'Rendered from the local npm fixture';");
  async function pack(manifest, origin, filename) {
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
    const archive = join(work, filename);
    await promisify(execFile)('tar', ['-czf', archive, '-C', work, 'package']);
    const tarball = await readFile(archive);
    const published = { ...manifest, dist: { tarball: new URL(filename, origin).href,
      integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64') } };
    return { tarball, published };
  }
  const label = await pack({ name, version, main: 'index.js', scripts: { postinstall: 'touch ignored-script-ran' } }, approved, 'label.tgz');
  const unexpectedRequests = [];
  async function listen(port, handler) {
    const server = createServer(handler);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  }
  let withForeign;
  if (foreign) {
    const leaf = await pack({ name: 'foreign-leaf', version }, foreignRegistry + '/', 'foreign.tgz');
    withForeign = await pack({ name: withForeignDependency, version,
      dependencies: { 'foreign-leaf': leaf.published.dist.tarball } }, approved, 'with-foreign-dependency.tgz');
    await listen(registryPort - 1, (req, res) => {
      unexpectedRequests.push(req.url);
      if (req.url === '/foreign.tgz') res.end(leaf.tarball);
      else res.writeHead(404).end();
    });
  }
  const sibling = prefix ? await pack({ name: 'sibling-leaf', version }, registry + '/other/', 'sibling-leaf.tgz') : undefined;
  const withSibling = prefix ? await pack({ name: withSiblingDependency, version,
    dependencies: { 'sibling-alias': 'npm:sibling-leaf@' + version } }, approved, 'with-sibling-dependency.tgz') : undefined;
  const pathname = new URL(approved).pathname;
  const requests = [];
  await listen(registryPort, (req, res) => {
    const path = decodeURIComponent(req.url);
    requests.push(path);
    const metadata = path === pathname + name ? label : path === pathname + withForeignDependency ? withForeign
      : path === pathname + withSiblingDependency ? withSibling : path === pathname + 'sibling-leaf' ? sibling : undefined;
    if (metadata) {
      const { published } = metadata;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name: published.name, 'dist-tags': { latest: version }, versions: { [version]: published } }));
    } else if (path === pathname + 'label.tgz') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(label.tarball);
    } else if (withForeign && path === pathname + 'with-foreign-dependency.tgz') {
      res.end(withForeign.tarball);
    } else if (withSibling && path === pathname + 'with-sibling-dependency.tgz') {
      res.end(withSibling.tarball);
    } else if (sibling && path === '/other/sibling-leaf.tgz') {
      res.end(sibling.tarball);
    } else {
      res.writeHead(404).end();
    }
  });
  const previous = process.env.JENZI_NPM_REGISTRY;
  process.env.JENZI_NPM_REGISTRY = prefix ? approved : registry;
  t.after(() => {
    if (previous === undefined) delete process.env.JENZI_NPM_REGISTRY;
    else process.env.JENZI_NPM_REGISTRY = previous;
  });
  return { requests, unexpectedRequests, approved };
}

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

  const approved = await decide('Allow once');
  toolOutput(approved.results[0], 'workspace.add_package');
  assert.ok(requests.includes('/' + name) && requests.includes('/label.tgz'), JSON.stringify(requests));
  assert.equal(JSON.parse(await readFile(join(deps, 'package.json'), 'utf8')).dependencies[name], version);
  await assert.rejects(stat(join(deps, 'node_modules', name, 'ignored-script-ran')), { code: 'ENOENT' });
  assert.deepEqual(await read(), before, 'Installation must not rewrite app source');

  const edit = path => ({ toolId: 'workspace.write_files', input: { files: { 'web/src/main.jsx': main(path) } } });
  toolOutput((await turn([edit(name)], id)).results[0], 'workspace.write_files');
  await preview.getByRole('heading', { name: 'Rendered from the local npm fixture' }).waitFor();
  proveTool(t, 'workspace.add_package', 'workspace');
  const built = await read();
  const unlisted = (await turn([edit('react-dom')], id)).results[0];
  assert.match(JSON.stringify(unlisted), /Unsupported import: react-dom/);
  assert.deepEqual(await read(), built);

  // Ranges and tags are fine (npm resolves them); only non-registry sources are refused.
  const invalid = (await turn([add('git+https://example.com/label.git')], id)).results[0];
  assert.match(JSON.stringify(invalid), /registry version/i);
  // Expo and Vue apps add packages too (owner 2026-12-16). Linked apps keep their own pinned lockfile.
  const app = await call('apps.create', { name: 'linked package fixture', platform: 'linked' });
  const refused = (await turn([add()], app.id)).results[0];
  assert.match(JSON.stringify(refused), /Linked apps/);
  await assert.rejects(stat(join(profile, app.id, 'deps')), { code: 'ENOENT' });
  t.diagnostic('Denial changed nothing. The exact package installed from loopback, scripts stayed off, and the browser rendered it. Unlisted imports and unsupported platforms were refused.');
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
    await card.getByRole('button', { name: 'Allow once', exact: true }).click();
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
    await card.getByRole('button', { name: 'Allow once', exact: true }).click();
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
