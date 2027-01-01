import { pageTool } from './shell-tools.mjs';
import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { newCase } from './browser.mjs';
import electron from 'electron';
import { startShell } from '../server/start.mjs';
import { stageSdk } from './fixtures/phone-sdk.mjs';
import { unsealDirs } from './sealed-guidance.mjs';

const port = '5411';
const origin = `http://127.0.0.1:${port}`;

async function createLinked(name, { shell, page }) {
  if (page) return pageTool(page, 'apps.create', { name, platform: 'linked' });
  const reply = await fetch(`${origin}/api/tools/call`, {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin, 'content-type': 'application/json' },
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
  // The owner opening a Both app's Phone face starts the QR by itself.
  await page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Phone', exact: true }).click();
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

/** Metro's own http URL at the QR's plain exp://<lan-ip>:<port>. */
const metroUrl = (qr, path = '/') => new URL(path, 'http://' + qr.host);

/** Reads the linked Board address Expo inlined into the native bundle, as Expo Go would load it. */
async function phoneBundle(qr) {
  assert.equal(qr.href, 'exp://' + qr.host, 'The QR is a plain exp://<lan-ip>:<port>');
  const manifest = await fetch(metroUrl(qr), { headers: { 'expo-platform': 'android', accept: 'application/expo+json' } });
  assert.equal(manifest.status, 200);
  const launchUrl = (await manifest.json()).launchAsset.url;
  assert.ok(URL.canParse(launchUrl) && new URL(launchUrl).origin === metroUrl(qr).origin,
    'Expo Go needs an absolute bundle URL at the QR host: ' + launchUrl);
  const bundle = await fetch(launchUrl, { signal: AbortSignal.timeout(65_000) });
  assert.equal(bundle.status, 200, bundle.ok ? undefined : (await bundle.text()).slice(0, 500));
  const source = await bundle.text();
  const boardApi = [...source.matchAll(new RegExp('http://' + qr.hostname.replaceAll('.', '\\.') + ':(\\d+)(?!\\d)', 'g'))]
    .find(([, boardPort]) => boardPort !== qr.port)?.[0];
  assert.ok(boardApi, 'The native bundle must use a LAN board beside Metro');
  return { board: new URL('/board', boardApi) };
}

// The time limits only catch a hang. Each test copies the whole Expo SDK and builds two cold bundles: about 75 seconds
// on a Linux machine, four minutes on a CI Mac.
test('linked phone preview uses its saved task limit before any web preview publishes', { timeout: 360_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-qr-rule-'));
  process.env.JENZI_PORT = port;
  let shell, context;
  t.after(async () => {
    try { await context?.close(); await shell?.close(); }
    finally {
      await unsealDirs({ root: data });
      await rm(data, { recursive: true, force: true });
    }
  });
  await stageSdk(data);
  shell = await startShell({ defaultDataDir: data });
  const { id } = await createLinked('Short titles', { shell });
  const source = join(data, id, 'files/core/logic.ts');
  const original = await readFile(source, 'utf8');
  assert.match(original, /maxTitleLength = 100;/);
  await writeFile(source, original.replace('maxTitleLength = 100;', 'maxTitleLength = 12;'));
  context = await newCase();
  const page = await context.newPage();
  await bindShellSession(page.context(), shell);
  // Do not let the desktop web build initialize the board rule before the phone starts. Stub only the web render:
  // the change stream still arrives, so the preview stops "Updating…" and the Phone face starts the QR.
  await page.route('**/api/tools/call', (route) => route.request().postDataJSON()?.tool === 'workspace.preview'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ artifact: null }) })
    : route.fallback());
  await page.goto(`${origin}/live-preview?app=${id}`);
  const qr = await openFromPanel(page);
  const { board: url } = await phoneBundle(qr);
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

async function waitUntil(predicate, message, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await predicate()) return;
    await sleep(150);
  }
  assert.fail(message);
}

test('Electron phone preview closes its listeners and Metro process tree on window close and quit', {
  timeout: 420_000, skip: process.platform !== 'darwin',
}, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-qr-desktop-'));
  const data = join(scratch, 'data');
  try { await stageSdk(data); }
  catch (error) {
    await unsealDirs({ root: scratch });
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
  const debugPort = 5416;
  const log = [];
  const desktop = spawn(electron, [fileURLToPath(new URL('../desktop.mjs', import.meta.url)),
    `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1'], {
    // The desktop reads JENZI_CDP_PORT over the command-line switch, so an inherited "off" would close the port.
    env: { ...process.env, JENZI_PORT: port, JENZI_CDP_PORT: String(debugPort), JENZI_SHELL_DATA_DIR: data,
      JENZI_ELECTRON_PROFILE: join(scratch, 'profile') },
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
    } finally {
      await unsealDirs({ root: scratch });
      await rm(scratch, { recursive: true, force: true });
    }
  });
  // A first launch on a CI Mac takes longer than the 9 seconds the other waits allow.
  await waitUntil(() => log.join('').includes('Jenzi desktop is running') || desktop.exitCode !== null, 'Desktop did not start', 600);
  assert.ok(log.join('').includes('Jenzi desktop is running'), 'Desktop did not start\n' + log.join('').slice(-2000));
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const [context] = browser.contexts();
  const main = context.pages().find((page) => page.url().startsWith(origin)) ?? await context.waitForEvent('page');
  const { id } = await createLinked('Fieldnotes verification', { page: main });
  const { id: otherId } = await createLinked('Unshared board', { page: main });
  await main.goto(`${origin}/workspace?app=${id}`);
  await main.getByRole('tab', { name: 'Preview' }).click();
  const opened = context.waitForEvent('page');
  await main.getByRole('button', { name: 'Open preview in its own window' }).click();
  const popup = await opened;
  const qr = await openFromPanel(popup);
  const metroPort = Number(qr.port);
  assert.equal(await (await fetch(metroUrl(qr, '/status'))).text(), 'packager-status:running');
  const { board } = await phoneBundle(qr);
  const boardPort = Number(board.port);
  assert.equal((await fetch(board)).status, 200);
  assert.equal((await fetch(board, { headers: { Origin: 'https://example.invalid' } })).status, 403);
  // The Board route is plain and LAN-reachable, but serves only this app's Board, never Jenzi's API.
  for (const path of ['/api/tools/call', '/status', '/package.json', `/${otherId}/board`, '/board/../api/tools/call']) {
    assert.equal((await fetch(new URL(path, board))).status, 404, 'Board route rejected ' + path);
  }
  assert.equal((await fetch(new URL('/api/tools/call', board), { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.list', input: {} }) })).status, 404, 'The LAN Board route never dispatches an admin POST');
  assert.equal(listenerPid(boardPort), desktop.pid);
  const metro = listenerPid(metroPort);
  assert.ok(metro && metro !== desktop.pid && descendants(desktop.pid).includes(metro), 'Metro is a separate desktop child');
  const processes = [metro, ...descendants(metro)];
  await popup.getByRole('button', { name: 'Return to Jenzi' }).click();
  await waitUntil(() => !listenerPid(boardPort) && !listenerPid(metroPort) && !processes.some(existsPid),
    'Closing the preview window must remove the Board route, Metro and its workers');
  // The session folder is removed only after Metro exits, so it can outlive those processes for a moment.
  const phone = join(data, 'expo/phone');
  await waitUntil(async () => !(await readdir(phone)).length, 'Closing the preview window left a phone session');
  assert.deepEqual(await readdir(phone), []);

  await main.getByRole('tab', { name: 'Preview' }).click();
  const second = await openFromPanel(main);
  assert.equal(second.href, 'exp://' + second.host);
  const quitting = [desktop.pid, ...descendants(desktop.pid)];
  // SIGTERM enters the same Electron app.quit()/before-quit path as the desktop quit action.
  desktop.kill('SIGTERM');
  const [code, signal] = await exited;
  assert.equal(signal, null);
  assert.ok(code === 0 || code === 128 + 15, `Unexpected quit exit code: ${code}`);
  await waitUntil(() => ![port, debugPort, second.port, metroPort, boardPort].some(listenerPid) && !quitting.some(existsPid),
    'Quitting Jenzi must remove its listeners and process tree');
  // A session left behind says which failed: an intact folder was never removed, a part-empty one failed part way.
  const left = await readdir(phone);
  const contents = await Promise.all(left.map(async (name) => name + ': ' + (await readdir(join(phone, name))).join(', ')));
  assert.deepEqual(left, [], 'Quitting left a phone session.\n' + contents.join('\n') + '\n' + log.join('').slice(-4000));
});
