import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import electron from 'electron';
import { startShell } from '../server/start.mjs';

const openLabel = 'Open on a real phone';
const port = '5411';
const origin = `http://127.0.0.1:${port}`;

async function createLinked(name) {
  const reply = await fetch(`${origin}/api/tools/call`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name, platform: 'linked' } }),
  });
  assert.equal(reply.status, 200);
  return reply.json();
}

async function openFromPanel(page) {
  const response = page.waitForResponse((reply) => {
    const req = reply.request();
    return req.method() === 'POST' && req.postDataJSON()?.tool === 'workspace.phone_preview';
  }, { timeout: 65_000 });
  await page.getByRole('button', { name: openLabel }).click();
  const reply = await response;
  assert.equal(reply.status(), 200, reply.ok() ? undefined : await reply.text());
  const canvas = page.getByRole('img', { name: 'Phone preview QR code' });
  await canvas.waitFor();
  const { width, height, pixels } = await canvas.evaluate((node) => ({ width: node.width, height: node.height,
    pixels: [...node.getContext('2d').getImageData(0, 0, node.width, node.height).data] }));
  const { default: decode } = await import('jsqr');
  const qr = decode(Uint8ClampedArray.from(pixels), width, height);
  assert.ok(qr, 'The displayed QR decodes');
  return new URL(qr.data);
}

test('linked phone preview uses its saved task limit before any web preview publishes', { timeout: 90_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-qr-rule-'));
  process.env.JENZI_PORT = port;
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); await shell?.close(); }
    finally { await rm(data, { recursive: true, force: true }); }
  });
  shell = await startShell({ defaultDataDir: data });
  const { id } = await createLinked('Short titles');
  const source = join(data, id, 'files/packages/core/logic.ts');
  const original = await readFile(source, 'utf8');
  assert.match(original, /maxTitleLength = 100;/);
  await writeFile(source, original.replace('maxTitleLength = 100;', 'maxTitleLength = 12;'));
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  // Do not let the desktop web build initialize the board rule before the phone starts.
  await page.route('**/api/preview/changes?*', (route) => route.abort());
  await page.goto(`${origin}/live-preview?app=${id}`);
  const qr = await openFromPanel(page);
  const url = new URL('board', qr);
  async function add(title) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'add', title }) });
  }
  const accepted = await add('Phone task');
  assert.equal(accepted.status, 200, 'The board is connected and accepts a valid title');
  assert.ok((await accepted.json()).tasks.some(({ title }) => title === 'Phone task'));
  assert.equal((await add('A 13 char one')).status, 400, 'The phone board must reject a title over its staged 12-character limit');
});

function descendants(pid) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  const result = new Set([pid]);
  for (let size = 0; size !== result.size;) {
    size = result.size;
    for (const [child, parent] of rows) if (result.has(parent)) result.add(child);
  }
  result.delete(pid);
  return [...result];
}

function listenerPid(port) {
  try {
    const result = execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
    return Number(result.trim());
  } catch (error) {
    if (error.status === 1 && !error.stdout) return undefined;
    throw error;
  }
}

function existsPid(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function waitUntil(predicate, message) {
  for (let i = 0; i < 60; i++) {
    if (await predicate()) return;
    await sleep(150);
  }
  assert.fail(message);
}

function rawStatus(url, path) {
  // Fetch normalizes dot segments before transmission. Send the dummy path as written.
  return new Promise((resolve, reject) => {
    const request = get({ hostname: url.hostname, port: url.port, path, signal: AbortSignal.timeout(2_000) }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
  });
}

test('Electron phone preview closes its listeners and Metro process tree on window close and quit', {
  timeout: 150_000, skip: process.platform !== 'darwin',
}, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-qr-desktop-'));
  const data = join(scratch, 'data');
  const debugPort = 5416;
  const log = [];
  const desktop = spawn(electron, [fileURLToPath(new URL('../desktop.mjs', import.meta.url)),
    `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1'], {
    env: { ...process.env, JENZI_PORT: port, JENZI_SHELL_DATA_DIR: data, JENZI_ELECTRON_PROFILE: join(scratch, 'profile') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(desktop, 'exit');
  for (const stream of [desktop.stdout, desktop.stderr]) stream.on('data', (chunk) => log.push(String(chunk)));
  t.after(async () => {
    try {
      if (desktop.exitCode === null && desktop.signalCode === null) {
        desktop.kill('SIGTERM');
        await Promise.race([exited, sleep(5_000, undefined, { ref: false })]);
        if (desktop.exitCode === null && desktop.signalCode === null) { desktop.kill('SIGKILL'); await exited; }
      }
    } finally { await rm(scratch, { recursive: true, force: true }); }
  });
  await waitUntil(() => log.join('').includes('Jenzi desktop is running'), 'Desktop did not start');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const [context] = browser.contexts();
  const main = context.pages().find((page) => page.url().startsWith(origin)) ?? await context.waitForEvent('page');
  const { id } = await createLinked('Fieldnotes verification');
  const { id: otherId } = await createLinked('Unshared board');
  await main.goto(`${origin}/workspace?app=${id}`);
  await main.getByRole('tab', { name: 'Preview' }).click();
  const opened = context.waitForEvent('page');
  await main.getByRole('button', { name: 'Open preview in its own window' }).click();
  const popup = await opened;
  const qr = await openFromPanel(popup);
  const withToken = (route) => new URL(route, qr);
  const noToken = (route) => new URL('/' + route, qr);
  const badToken = new URL(qr);
  badToken.pathname = qr.pathname.replace(/[a-f0-9]{48}/, (value) => (value[0] === '0' ? '1' : '0') + value.slice(1));
  assert.match(qr.pathname, /^\/phone\/[a-f0-9]{48}\/$/);
  const landing = await fetch(qr);
  assert.equal(landing.status, 200);
  assert.equal(landing.headers.get('referrer-policy'), 'no-referrer');
  for (const url of [badToken, noToken('api/tools/call'), withToken('api/tools/call'), withToken('package.json'),
    withToken('src/App.tsx'), withToken('status'), withToken('index.map'), withToken(`${otherId}/board`),
    withToken('assets/?unstable_path=placeholder.txt')]) {
    assert.equal((await fetch(url)).status, 404, 'Gateway rejected ' + url.pathname.replace(qr.pathname, '<session>/'));
  }
  for (const url of [noToken('api/tools/call'), withToken('api/tools/call')]) {
    assert.ok([404, 405].includes((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'apps.list', input: {} }) })).status), 'The LAN gateway never dispatches an admin POST');
  }
  for (const path of ['assets/../dummy.png', 'assets/%2e%2e/dummy.png', 'assets/?unstable_path=../dummy.png']) {
    assert.equal(await rawStatus(qr, qr.pathname + path), 404, 'Do not serve dot segments in asset paths');
  }
  const board = await fetch(withToken('board'));
  assert.equal(board.status, 200);
  assert.equal((await fetch(withToken('board'), { headers: { Origin: 'https://example.invalid' } })).status, 403);

  const manifest = await fetch(qr, { headers: { 'expo-platform': 'android', accept: 'application/expo+json' } });
  assert.equal(manifest.status, 200);
  const launchUrl = (await manifest.json()).launchAsset.url;
  assert.ok(URL.canParse(launchUrl) && launchUrl.startsWith(qr.href), 'Expo Go needs an absolute bundle URL under the token: ' + launchUrl);
  const bundle = await fetch(launchUrl);
  assert.equal(bundle.status, 200, bundle.ok ? undefined : (await bundle.text()).slice(0, 500));
  await bundle.arrayBuffer();
  const phonePort = Number(qr.port);
  const metroPort = phonePort === 5419 ? 5418 : 5419;
  assert.equal(listenerPid(phonePort), desktop.pid);
  const metro = listenerPid(metroPort);
  assert.ok(metro && metro !== desktop.pid && descendants(desktop.pid).includes(metro), 'Metro is a separate desktop child');
  const processes = [metro, ...descendants(metro)];
  await popup.getByRole('button', { name: 'Return to Jenzi' }).click();
  await waitUntil(() => !listenerPid(phonePort) && !listenerPid(metroPort) && !processes.some(existsPid),
    'Closing the preview window must remove the gateway, Metro and its workers');
  assert.deepEqual(await readdir(join(data, 'expo/phone')), []);

  await main.getByRole('tab', { name: 'Preview' }).click();
  const second = await openFromPanel(main);
  assert.notEqual(second.pathname, qr.pathname);
  assert.equal((await fetch(new URL(qr.pathname, second))).status, 404, 'Revoked token stays rejected on the live gateway');
  const quitting = [desktop.pid, ...descendants(desktop.pid)];
  // SIGTERM enters the same Electron app.quit()/before-quit path as the desktop quit action.
  desktop.kill('SIGTERM');
  const [code, signal] = await exited;
  assert.equal(signal, null);
  assert.ok(code === 0 || code === 128 + 15, `Unexpected quit exit code: ${code}`);
  await waitUntil(() => ![port, debugPort, second.port, metroPort].some(listenerPid) && !quitting.some(existsPid),
    'Quitting Jenzi must remove its listeners and process tree');
  assert.deepEqual(await readdir(join(data, 'expo/phone')), []);
});
