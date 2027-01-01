import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { once } from 'node:events';
import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const name = 'Offline Vue app';
const entry = 'src/main.js';

test('Bundled Vue runtime and license match their recorded SHA-256 hashes', async () => {
  const directory = new URL('../assets/vue/', import.meta.url);
  const readme = await readFile(new URL('README.md', directory), 'utf8');
  for (const file of ['vue.runtime.esm-browser.prod.js', 'LICENSE']) {
    const contents = await readFile(new URL(file, directory));
    const hash = createHash('sha256').update(contents).digest('hex');
    assert.ok(readme.split('\n').includes(`${hash}  ${file}`), `SHA-256 mismatch for ${file}`);
  }
});

test('Vue New App seeds source and renders an interactive Preview offline', { timeout: 90_000 }, async t => {
  const { call, page, profile, scratch, url } = await actionFixture(t, { scratchRoot });
  const tab = await page('/brand/jenzi-mark-black-64.png');
  const external = [];
  await tab.context().route('**/*', route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin === url) return route.continue();
    // Fonts included: Jenzi serves its own, so even Google Fonts counts as an external request.
    external.push(target.href);
    return route.abort();
  });
  const installerLog = join(scratch, 'install-attempts');
  await writeFile(installerLog, '');
  for (const command of ['npm', 'pnpm', 'yarn', 'npx', 'bun', 'corepack']) {
    await writeFile(join(scratch, 'bin', command), `#!/bin/sh\nprintf '%s\\n' '${command}' >> '${installerLog}'\nexit 77\n`, { mode: 0o700 });
  }

  await tab.goto(url + '/apps');
  await tab.getByRole('button', { name: 'New app', exact: true }).click();
  const form = tab.getByRole('form', { name: 'New app', exact: true });
  const radio = form.getByRole('radio', { name: 'Vue (web)', exact: true });
  assert.equal(await radio.count(), 1, 'New App has no Vue radio');
  await form.getByRole('textbox', { name: 'App name' }).fill(name);
  await radio.check();
  await form.getByRole('button', { name: 'Create app', exact: true }).click();
  await tab.waitForURL(url + '/workspace?app=*');
  const slug = new URL(tab.url()).searchParams.get('app');
  const apps = await call('apps.list', {});
  const { id } = apps.find(app => app.slug === slug);
  assert.deepEqual(apps.map(app => [app.id, app.name, app.platform]), [[id, name, 'vue']]);
  const before = await call('workspace.read_source', { id });
  assert.equal(before.platform, 'vue');
  assert.deepEqual(Object.keys(before.files).sort(), ['__tests__/e2e/README.md', '__tests__/integration/README.md',
    '__tests__/unit/README.md', 'index.html', 'jenzi-check.mjs', 'package.json', entry, 'vite.config.js']);
  assert.equal(JSON.parse(before.files['package.json']).dependencies.vue, '3.5.43');
  assert.equal(await readFile(join(profile, id, 'files', entry), 'utf8'), before.files[entry]);

  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  const iframe = tab.frameLocator('iframe[title="Vue app preview"]');
  await iframe.getByRole('button', { name: 'Count: 0', exact: true }).click();
  await iframe.getByRole('button', { name: 'Count: 1', exact: true }).waitFor();
  const content = before.files[entry].replace('Count:', 'Edited count:');
  assert.notEqual(content, before.files[entry]);
  const after = await call('workspace.write_files', { id, revision: before.revision, files: { [entry]: content } });
  assert.notEqual(after.revision.revisionId, before.revision.revisionId);
  await iframe.getByRole('button', { name: 'Edited count: 0', exact: true }).click();
  await iframe.getByRole('button', { name: 'Edited count: 1', exact: true }).waitFor();

  await tab.goto(url + '/apps');
  await tab.getByRole('link', { name, exact: true }).click();
  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  await iframe.getByRole('button', { name: 'Edited count: 0', exact: true }).waitFor();
  assert.equal(new URL(tab.url()).searchParams.get('app'), slug);
  assert.equal(await tab.getByRole('region', { name: 'Real phone preview' }).count(), 0);
  assert.equal(await tab.getByRole('button', { name: 'Show phone preview' }).count(), 0);
  assert.equal(await readFile(installerLog, 'utf8'), '', 'Create or Preview invoked a package command');
  assert.deepEqual(external, [], 'Create or Preview attempted an external browser request');
});

function runDev(directory, port) {
  const child = spawn('npm', ['run', 'dev', '--offline'], { cwd: directory, detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(port), npm_config_offline: 'true' } });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs += chunk; });
  const closed = once(child, 'close');
  return { child, closed, logs: () => logs, stop: async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    }
    await closed;
  } };
}

test('Vue starter dev binds the assigned PORT offline', { timeout: 90_000 }, async t => {
  const { request, call, page, scratch } = await actionFixture(t, { scratchRoot });
  const response = await request('apps.create', { name: 'Exported Vue fixture', platform: 'vue' });
  const app = await response.json();
  assert.equal(response.status, 200, 'apps.create must provision the Vue scaffold: ' + JSON.stringify(app));
  const { files } = await call('workspace.read_source', { id: app.id });
  const manifest = JSON.parse(files['package.json']);
  assert.ok(manifest.scripts.dev, 'The Vue scaffold must supply a dev script');
  assert.equal(manifest.dependencies.vue, '3.5.43');
  assert.equal(manifest.devDependencies.vite, '7.3.8');
  const exported = join(scratch, 'exported-vue');
  for (const [path, source] of Object.entries(files)) {
    const location = join(exported, path);
    await mkdir(dirname(location), { recursive: true });
    await writeFile(location, source);
  }
  // Reuse installed pins without making any package downloads into the fixture.
  const vue = dirname(fileURLToPath(import.meta.resolve('vue/package.json')));
  const vite = dirname(fileURLToPath(import.meta.resolve('vite/package.json')));
  for (const [pkg, path, version] of [['vue', vue, '3.5.43'], ['vite', vite, '7.3.8']]) {
    assert.equal(JSON.parse(await readFile(join(path, 'package.json'), 'utf8')).version, version);
    await mkdir(join(exported, 'node_modules', '.bin'), { recursive: true });
    await symlink(await realpath(path), join(exported, 'node_modules', pkg), 'junction');
  }
  await symlink(join(vite, 'bin', 'vite.js'), join(exported, 'node_modules', '.bin', 'vite'));

  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  listener.close();
  await once(listener, 'close');
  const dev = runDev(exported, port);
  t.after(dev.stop);
  const devUrl = `http://127.0.0.1:${port}/`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(devUrl).then(value => value.ok, () => false) || dev.child.exitCode !== null) break;
    await delay(100);
  }
  // CI terminals colour Vite's port number, which splits it from the host in the raw log.
  assert.match(stripVTControlCharacters(dev.logs()), new RegExp(`localhost:${port}|127\\.0\\.0\\.1:${port}`), 'Vite must bind the assigned PORT');
  const tab = await page('/brand/jenzi-mark-black-64.png');
  await tab.context().route('**/*', route => route.request().url().startsWith(devUrl) ? route.continue() : route.abort());
  assert.ok((await tab.goto(devUrl)).ok());
  await tab.getByRole('button', { name: 'Count: 0', exact: true }).click();
  await tab.getByRole('button', { name: 'Count: 1', exact: true }).waitFor();

  const conflict = runDev(exported, port);
  t.after(conflict.stop);
  const [code] = await Promise.race([conflict.closed, delay(10_000, null, { ref: false }).then(() => [null])]);
  assert.ok(Number.isInteger(code) && code !== 0, 'An occupied PORT must fail instead of drifting: ' + conflict.logs());
  assert.match(conflict.logs(), new RegExp(`Port ${port} is already in use`));
});
