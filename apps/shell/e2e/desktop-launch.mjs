import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../..', import.meta.url));

export async function checkPortAvailable(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port }, resolve);
  });
  await new Promise(resolve => server.close(resolve));
}

// Jenzi can print that it is running before the window commits its first load. The window may already be listed with
// no URL yet, and then no further 'page' event arrives, so read the URLs again until one is Jenzi's.
export async function jenziPage(browser, origin) {
  const pages = () => browser.contexts().flatMap(context => context.pages());
  const find = () => pages().find(page => URL.parse(page.url())?.origin === origin);
  for (let i = 0; i < 250 && !find(); i++) await sleep(100);
  const page = find();
  assert.ok(page, `Playwright should see the Jenzi page at ${origin}, not: ${pages().map(page => page.url()).join(', ')}`);
  return page;
}

export function launchDesktop(scratch, { args, port, cdp, command = 'pnpm', env = process.env }) {
  const desktop = spawn(command, args, {
    cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...env,
      JENZI_PORT: String(port),
      JENZI_CDP_PORT: String(cdp),
      JENZI_SHELL_DATA_DIR: join(scratch, 'workspace'),
      JENZI_ELECTRON_PROFILE: join(scratch, 'profile'),
    },
  });
  let log = '';
  for (const stream of [desktop.stdout, desktop.stderr]) stream.on('data', chunk => { log += chunk; });
  let finished = false;
  const closed = new Promise(resolve => desktop.once('close', (code, signal) => {
    finished = true;
    resolve({ code, signal });
  }));
  let spawnError;
  desktop.once('error', error => { spawnError = error; });
  const waitForExit = (ms) => Promise.race([closed, sleep(ms, undefined, { ref: false })]);
  const startLine = `Jenzi desktop is running at http://127.0.0.1:${port}`;
  return {
    get log() { return log; },
    waitForExit,
    async waitForStart() {
      for (let i = 0; i < 100 && !log.includes(startLine) && !finished; i++) await sleep(200);
      if (spawnError) throw spawnError;
      assert.ok(log.includes(startLine), `Jenzi did not start on port ${port}\n${log}`);
      return log.split('\n').find(line => line.includes(startLine));
    },
    async stop() {
      if (!desktop.pid || finished) return;
      const signalGroup = (signal) => {
        try { process.kill(-desktop.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      };
      signalGroup('SIGTERM');
      if (!(await waitForExit(5_000))) {
        signalGroup('SIGKILL');
        await closed;
      }
    },
  };
}
