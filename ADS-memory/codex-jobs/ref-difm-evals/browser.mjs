// Launches Playwright's bundled Chromium (never Google Chrome.app, never channel: 'chrome').
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

function cacheDir() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (process.platform === 'win32') return path.join(os.homedir(), 'AppData/Local/ms-playwright');
  return path.join(os.homedir(), '.cache/ms-playwright');
}

const CANDIDATES = [
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-linux64/chrome',
  'chrome-linux/chrome',
  'chrome-win64/chrome.exe',
];

/** The Chromium this playwright-core expects, or else the newest bundled Chromium in the Playwright cache. */
export function bundledChromium() {
  const expected = chromium.executablePath();
  if (expected && existsSync(expected)) return expected;
  const root = cacheDir();
  const dirs = existsSync(root) ? readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : [];
  for (const d of dirs) for (const c of CANDIDATES) {
    const p = path.join(root, d, c);
    if (existsSync(p)) return p;
  }
  throw new Error('No Playwright bundled Chromium found. Run `pnpm exec playwright-core install chromium` once.');
}

export async function launchBrowser({ headless = true, executable, log = () => {} }) {
  const executablePath = executable ?? bundledChromium();
  if (/Google Chrome\.app/.test(executablePath)) throw new Error('Refusing to drive Google Chrome.app.');
  const server = await chromium.launchServer({ executablePath, headless, args: ['--no-first-run', '--no-default-browser-check'] });
  const pid = server.process().pid;
  log(`Chromium PID ${pid} (${executablePath})`);
  const browser = await chromium.connect(server.wsEndpoint());
  // browser.close() alone leaves the launchServer Chromium running and node never exits; close() ends both.
  const close = async () => {
    // Already-closed browsers throw here; that is the expected end state, so record it and keep shutting down.
    try { await browser.close(); } catch (err) { log(`browser close skipped: ${err.message.split('\n')[0]}`); }
    try { await server.close(); } catch (err) { log(`server close skipped: ${err.message.split('\n')[0]}`); }
    try { server.process().kill('SIGKILL'); } catch (err) { log(`server kill skipped (already gone?): ${err.message.split('\n')[0]}`); }
  };
  return { browser, server, pid, close };
}
