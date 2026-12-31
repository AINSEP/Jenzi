import { pageTool } from './shell-tools.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { chromium } from 'playwright';
import { openPreviewFrame } from './preview-frame.fixture.mjs';
import { unsealDirs } from './sealed-guidance.mjs';

const host = '127.0.0.1';
const shellPort = 5415;
const lastPort = 5419;
const origin = `http://${host}:${shellPort}`;
const inRange = port => port >= shellPort && port <= lastPort;

async function hold(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return () => new Promise(resolve => server.close(resolve));
}

async function eventually(predicate, message) {
  for (let tries = 0; tries < 150; tries++) {
    if (predicate()) return;
    await wait(100);
  }
  assert.fail(message());
}

test('Web + Expo renders and syncs inside a scratch port range with the owner ports taken', { timeout: 150_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-instance-ports-'));
  const blockers = [];
  let desktop, browser, outside, exited;
  t.after(async () => {
    try {
      await outside?.close();
      await browser?.close();
    } finally {
      try {
        if (desktop?.pid && desktop.exitCode === null && desktop.signalCode === null) {
          desktop.kill('SIGTERM');
          if (!await Promise.race([exited.then(() => true), wait(5_000, false, { ref: false })])) {
            desktop.kill('SIGKILL');
            await exited;
          }
        }
      } finally {
        await Promise.all(blockers.map(close => close()));
        await unsealDirs({ root: scratch });
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
  });
  for (const port of [5412, 5414]) {
    try { blockers.push(await hold(port)); }
    catch (error) {
      // If the owner already holds a default, leave that listener alone.
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  await (await hold(shellPort))();
  desktop = spawn(electron, [fileURLToPath(new URL('../desktop.mjs', import.meta.url))], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, JENZI_PORT: String(shellPort), JENZI_PORT_RANGE: `${shellPort}-${lastPort}`,
      JENZI_CDP_PORT: String(lastPort), JENZI_SHELL_DATA_DIR: join(scratch, 'workspace'), JENZI_ELECTRON_PROFILE: join(scratch, 'profile') },
  });
  let log = '';
  desktop.on('error', error => { log += error.message; });
  for (const stream of [desktop.stdout, desktop.stderr]) stream.on('data', chunk => { log += chunk; });
  exited = new Promise(resolve => desktop.once('close', resolve));
  await eventually(() => log.includes(`Jenzi desktop is running at ${origin}`) || desktop.exitCode !== null, () => log);
  assert.match(log, /Jenzi desktop is running at http:\/\/127\.0\.0\.1:5415 \(PID \d+, CDP http:\/\/127\.0\.0\.1:5419\)/);

  browser = await chromium.connectOverCDP('http://127.0.0.1:' + lastPort);
  const [context] = browser.contexts();
  // The window can exist before it has loaded Jenzi, and then no further page event arrives.
  const ownerTab = () => context.pages().find(tab => tab.url().startsWith(origin));
  await eventually(ownerTab, () => 'No window loaded Jenzi: ' + context.pages().map(tab => tab.url()).join(', '));
  const page = ownerTab();
  const call = (tool, input) => pageTool(page, tool, input);
  const { id } = await call('apps.create', { name: 'Scratch Fieldnotes', platform: 'linked' });
  const { artifact, error } = await call('workspace.preview', { id });
  assert.ok(artifact?.webUrl, `Web + Expo should build with 5412 and 5414 occupied: ${error}`);
  assert.ok(inRange(Number(new URL(artifact.webUrl).port)), `Preview URL is outside the scratch range: ${artifact.webUrl}`);

  // Never let a test browser request the owner's endpoints, even on a regression.
  const boardPorts = new Set();
  async function guard(target) {
    await target.route('http://**/*', route => {
      const url = new URL(route.request().url());
      return url.hostname === host && inRange(Number(url.port)) ? route.continue() : route.abort();
    });
    target.on('response', response => {
      const url = new URL(response.url());
      if (response.ok() && url.pathname.endsWith('/board')) boardPorts.add(Number(url.port));
    });
  }
  await guard(context);
  await page.goto(origin + '/live-preview?app=' + id);
  const web = page.frameLocator('iframe[title="React web preview"]');
  // Electron has no CDP "new page", so the outside page is a browser of its own, held to the same ports.
  outside = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const outsideContext = await outside.newContext();
  await guard(outsideContext);
  const other = await openPreviewFrame(await outsideContext.newPage(), origin, artifact.webUrl);
  const visible = locator => locator.waitFor({ state: 'visible', timeout: 20_000 });
  await Promise.all([web, other].map(frame => visible(frame.getByRole('heading', { name: /Small steps/ }))));
  const task = 'Sync across scratch previews';
  await web.getByRole('textbox', { name: 'New task' }).fill(task);
  await web.getByRole('button', { name: 'Add task' }).click();
  await visible(other.getByRole('checkbox', { name: task }));
  await other.getByRole('checkbox', { name: task }).click();
  await visible(web.getByRole('checkbox', { name: task, checked: true }));

  assert.equal(boardPorts.size, 1, 'Both previews must use a single Board API.');
  const expected = [shellPort, lastPort, Number(new URL(artifact.webUrl).port), ...boardPorts];
  const sockets = execFileSync('lsof', ['-nP', '-a', '-p', String(desktop.pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' });
  const listening = sockets.split('\n').filter(line => line.startsWith('n')).map(line => Number(line.split(':').at(-1)));
  assert.ok(listening.every(inRange), `Scratch desktop bound a port outside its range:\n${sockets}`);
  assert.deepEqual([...new Set(listening)].sort(), expected.sort());
  t.diagnostic(`Scratch desktop TCP listeners: ${listening.sort().join(', ')}`);
});
