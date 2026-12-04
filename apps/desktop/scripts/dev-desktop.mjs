#!/usr/bin/env node

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const defaultRendererUrl = 'http://localhost:5573';
const configuredRendererUrl = process.env.JENZI_DESKTOP_UI_URL?.trim();
const rendererUrl = configuredRendererUrl || defaultRendererUrl;
const defaultAdminUrl = 'http://localhost:5373';
const configuredAdminUrl = process.env.JENZI_ADMIN_DEV_URL?.trim();
const adminUrl = configuredAdminUrl || defaultAdminUrl;

let rendererProcess;
let adminProcess;
let electronProcess;
let stopping = false;

function spawnCommand(args, options = {}) {
  return spawn(pnpmCommand, args, {
    cwd: desktopDir,
    env: process.env,
    stdio: 'inherit',
    ...options,
  });
}

function waitForExit(child, label) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${label} exited with ${signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`}`));
    });
  });
}

async function isExpectedPage(url, expectedText) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(750) });
    if (!response.ok) return false;
    return expectedText === undefined || (await response.text()).includes(expectedText);
  } catch {
    return false;
  }
}

async function waitForUrl(label, url, child, expectedText, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`${label} exited before ${url} became reachable.`);
    }
    if (await isExpectedPage(url, expectedText)) return;
    await new Promise((resolve) => setTimeout(resolve, 125));
  }
  throw new Error(`${label} did not become reachable at ${url} within ${timeoutMs}ms.`);
}

function stopChild(child, signal = 'SIGTERM') {
  if (child && child.exitCode === null && !child.killed) child.kill(signal);
}

function stop(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  stopChild(electronProcess, signal);
  stopChild(rendererProcess, signal);
  stopChild(adminProcess, signal);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => stop(signal));
}

try {
  console.log('[jenzi-desktop] building main process and preload');
  await waitForExit(spawnCommand(['run', 'build']), 'Desktop build');

  if (configuredRendererUrl) {
    console.log(`[jenzi-desktop] using configured renderer at ${rendererUrl}`);
  } else if (await isExpectedPage(rendererUrl, '<title>Jenzi</title>')) {
    console.log(`[jenzi-desktop] reusing renderer already running at ${rendererUrl}`);
  } else {
    console.log(`[jenzi-desktop] starting renderer at ${rendererUrl}`);
    rendererProcess = spawnCommand([
      'run',
      'dev:renderer',
      '--host',
      'localhost',
      '--port',
      '5573',
      '--strictPort',
    ]);
  }

  if (configuredAdminUrl) {
    console.log(`[jenzi-desktop] using configured Admin at ${adminUrl}`);
  } else if (await isExpectedPage(`${adminUrl}/admin/`, '<title>Jenzi Admin</title>')) {
    console.log(`[jenzi-desktop] reusing Admin already running at ${adminUrl}`);
  } else {
    console.log(`[jenzi-desktop] starting Admin at ${adminUrl}`);
    adminProcess = spawnCommand(
      ['--filter', '@jenzi/admin', 'dev', '--host', 'localhost', '--port', '5373', '--strictPort'],
      { cwd: repoRoot },
    );
  }

  await Promise.all([
    waitForUrl('Desktop renderer', rendererUrl, rendererProcess, '<title>Jenzi</title>'),
    waitForUrl('Admin', `${adminUrl.replace(/\/$/, '')}/admin/`, adminProcess, '<title>Jenzi Admin</title>'),
  ]);
  console.log('[jenzi-desktop] opening Electron');
  electronProcess = spawnCommand(['run', 'start'], {
    env: {
      ...process.env,
      JENZI_DESKTOP_UI_URL: rendererUrl,
      JENZI_ADMIN_DEV_URL: adminUrl,
    },
  });
  const watchedProcesses = [waitForExit(electronProcess, 'Electron')];
  if (rendererProcess) {
    watchedProcesses.push(
      waitForExit(rendererProcess, 'Desktop renderer').then(() => {
        throw new Error('Desktop renderer stopped while Electron was still running.');
      }),
    );
  }
  if (adminProcess) {
    watchedProcesses.push(
      waitForExit(adminProcess, 'Admin').then(() => {
        throw new Error('Admin stopped while Electron was still running.');
      }),
    );
  }
  await Promise.race(watchedProcesses);
} catch (error) {
  console.error(`[jenzi-desktop] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  stop();
}
