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

const scratchRoot = join(homedir(), '.local/share/jenzi-test-scratch/job2');
const registry = 'http://127.0.0.1:5429';
const name = '@jenzi-fixture/label', version = '1.2.3';
const add = (version = '1.2.3') => ({ toolId: 'workspace.add_package', input: { name, version } });
const main = path => `import {createRoot} from 'react-dom/client'; import label from '${path}'; createRoot(document.getElementById('root')).render(<h1>{label}</h1>);`;

async function registryFixture(t) {
  await mkdir(scratchRoot, { recursive: true });
  const work = await mkdtemp(join(scratchRoot, 'registry-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const pkg = join(work, 'package');
  await mkdir(pkg);
  const manifest = { name, version, main: 'index.js', scripts: { postinstall: 'touch ignored-script-ran' } };
  await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(pkg, 'index.js'), "module.exports = 'Rendered from the local npm fixture';");
  const archive = join(work, 'label.tgz');
  await promisify(execFile)('tar', ['-czf', archive, '-C', work, 'package']);
  const tarball = await readFile(archive);
  const published = { ...manifest, dist: { tarball: registry + '/label.tgz',
    integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64') } };
  const requests = [];
  const server = createServer((req, res) => {
    const path = decodeURIComponent(req.url);
    requests.push(path);
    if (path === '/' + name) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name, 'dist-tags': { latest: version }, versions: { [version]: published } }));
    } else if (path === '/label.tgz') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(tarball);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(5429, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const previous = process.env.JENZI_NPM_REGISTRY;
  process.env.JENZI_NPM_REGISTRY = registry;
  t.after(() => {
    if (previous === undefined) delete process.env.JENZI_NPM_REGISTRY;
    else process.env.JENZI_NPM_REGISTRY = previous;
  });
  return requests;
}

test('approved exact package renders in React Preview', { timeout: 200_000 }, async t => {
  const requests = await registryFixture(t);
  const { call, page, profile, send, turn } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Package fixture', platform: 'react' });
  const read = () => call('workspace.read_source', { id });
  const deps = join(profile, id, 'deps');
  await call('workspace.write_files', { id, revision: (await read()).revision,
    files: { 'src/main.jsx': "import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>Before package</h1>);" } });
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

  const edit = path => ({ toolId: 'workspace.write_files', input: { files: { 'src/main.jsx': main(path) } } });
  toolOutput((await turn([edit(name)], id)).results[0], 'workspace.write_files');
  await preview.getByRole('heading', { name: 'Rendered from the local npm fixture' }).waitFor();
  const built = await read();
  const unlisted = (await turn([edit('react-dom')], id)).results[0];
  assert.match(JSON.stringify(unlisted), /Unsupported import: react-dom/);
  assert.deepEqual(await read(), built);

  const invalid = (await turn([add('^1.2.3')], id)).results[0];
  assert.match(JSON.stringify(invalid), /exact semver/i);
  for (const platform of ['expo', 'linked']) {
    const app = await call('apps.create', { name: platform + ' package fixture', platform });
    const refused = (await turn([add()], app.id)).results[0];
    assert.match(JSON.stringify(refused), /not yet/i);
    await assert.rejects(stat(join(profile, app.id, 'deps')), { code: 'ENOENT' });
  }
  t.diagnostic('Denial changed nothing. The exact package installed from loopback, scripts stayed off, and the browser rendered it. Unlisted imports and unsupported platforms were refused.');
});
