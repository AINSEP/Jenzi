import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { checkPortAvailable, launchDesktop } from './desktop-launch.mjs';
import { unsealDirs } from './sealed-guidance.mjs';

const shellPort = 5415;
const cdpPort = 5416;
const secondShellPort = 5417;
const shellURL = `http://127.0.0.1:${shellPort}`;
const cdpURL = `http://127.0.0.1:${cdpPort}`;

function assertConnectionRefused(host) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port: cdpPort });
    socket.setTimeout(2_000, () => socket.destroy(new Error(`TCP check timed out for ${host}:${cdpPort}`)));
    socket.once('connect', () => {
      socket.destroy();
      reject(new Error(`CDP unexpectedly accepts connections on ${host}:${cdpPort}`));
    });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
  });
}

test('desktop exposes the Jenzi page over loopback-only CDP', { timeout: 90_000 }, async (t) => {
  const lanIPs = Object.values(networkInterfaces()).flat().filter(iface => iface.family === 'IPv4' && !iface.internal);
  assert.ok(lanIPs.length, 'The CDP test needs a non-loopback IPv4 address for the LAN check');
  await Promise.all([shellPort, cdpPort, secondShellPort].map(checkPortAvailable));

  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-desktop-cdp-'));
  const launches = [];
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await Promise.all(launches.map(launch => launch.stop()));
      } finally {
        await unsealDirs({ root: scratch });
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
  });
  function launch(label, args, port, cdp) {
    const desktop = launchDesktop(join(scratch, label), { args, port, cdp });
    launches.push(desktop);
    return desktop;
  }

  const desktop = launch('enabled', ['desktop'], shellPort, cdpPort);
  const startLine = await desktop.waitForStart();

  let version, connectionError;
  for (let i = 0; i < 20; i++) {
    try {
      version = await fetch(`${cdpURL}/json/version`, { signal: AbortSignal.timeout(500) });
      break;
    } catch (error) {
      connectionError = error.cause?.code ?? error.message;
      await sleep(150);
    }
  }
  assert.ok(version?.ok, `Jenzi started, but ${cdpURL}/json/version did not answer (${version?.status ?? connectionError})\n${desktop.log}`);
  assert.equal(new URL((await version.json()).webSocketDebuggerUrl).host, `127.0.0.1:${cdpPort}`);

  browser = await chromium.connectOverCDP(cdpURL, { timeout: 10_000 });
  const pages = browser.contexts().flatMap(context => context.pages());
  const page = pages.find(page => new URL(page.url()).origin === shellURL) ?? pages.find(page => page.url() === 'about:blank');
  assert.ok(page, `Playwright should see the Jenzi page at ${shellURL}`);
  await page.waitForURL(url => url.origin === shellURL, { timeout: 10_000 });
  await page.getByRole('link', { name: 'Apps', exact: true }).first().waitFor({ timeout: 10_000 });
  await Promise.all(lanIPs.map(({ address }) => assertConnectionRefused(address)));
  assert.ok(startLine.includes(cdpURL), 'The desktop start line should include the CDP URL');

  const filtered = ['--filter', '@jenzi/shell', 'desktop'];
  const collision = launch('collision', filtered, secondShellPort, cdpPort);
  assert.equal((await collision.waitForExit(20_000))?.code, 1, collision.log);
  assert.ok(collision.log.includes(`Could not start CDP at ${cdpURL}. The port may already be in use.`), collision.log);
  assert.doesNotMatch(collision.log, /Jenzi desktop is running at/);

  await browser.close();
  browser = undefined;
  await desktop.stop();
  const disabled = launch('disabled', [...filtered, `--remote-debugging-port=${cdpPort}`], secondShellPort, 'off');
  assert.match(await disabled.waitForStart(), /CDP off/);
  await assertConnectionRefused('127.0.0.1');
});
