// Builds the browser-mode app once (`build:web`, what `pnpm run dev` runs first), then starts the
// web host on the eval port with a throwaway data dir, as often as the runner needs a fresh one.
// Stops every process it started by exact PID. Never touches any other port or process.
import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const FORBIDDEN_PORTS = new Set([5176, 5178, 5290]);

export function portBusy(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: 'localhost' });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

/** Every descendant PID of `root` (exact PIDs, read from `ps`). */
export function descendants(root) {
  const out = execFileSync('ps', ['-Ao', 'pid=,ppid='], { encoding: 'utf8' });
  const children = new Map();
  for (const line of out.trim().split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const found = [];
  const walk = (pid) => { for (const c of children.get(pid) ?? []) { found.push(c); walk(c); } };
  walk(root);
  return found;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function stopTree({ pid, log = () => {} }) {
  if (!pid || !alive(pid)) return;
  const tree = [pid, ...descendants(pid)];
  log(`stopping PIDs ${tree.join(' ')}`);
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  for (let i = 0; i < 30 && tree.some(alive); i++) await sleep(500);
  for (const p of tree.filter(alive)) { try { process.kill(p, 'SIGTERM'); } catch { /* gone */ } }
  for (let i = 0; i < 10 && tree.some(alive); i++) await sleep(500);
  for (const p of tree.filter(alive)) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
}

async function waitFor({ child, test, timeoutMs, logFile, what, log }) {
  let text = '';
  child.stdout.on('data', (d) => { text += d; });
  child.stderr.on('data', (d) => { text += d; });
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (test({ text, child })) return;
    if (child.exitCode !== null) throw new Error(`${what} exited early (code ${child.exitCode}). See ${logFile}.`);
    await sleep(500);
  }
  await stopTree({ pid: child.pid, log });
  throw new Error(`${what} did not finish within ${timeoutMs / 1000}s. See ${logFile}.`);
}

function launch({ command, args, cwd, env, logFile }) {
  const out = createWriteStream(logFile);
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  return child;
}

/** The desktop workspace's browser-mode build, also used by `pnpm run dev`. */
export async function buildApp({ repo, logFile, timeoutMs = 900_000, log = () => {} }) {
  const child = launch({ command: 'pnpm', args: ['--filter', 'difm-desktop', 'run', 'build:web'], cwd: repo, env: process.env, logFile });
  log(`building the app (PID ${child.pid}), log ${logFile}`);
  await waitFor({ child, test: ({ child: c }) => c.exitCode === 0, timeoutMs, logFile, what: 'The build', log });
}

/** Starts the built web host (dist/web/web-host) with `dataDir` on `port`; returns its PID and URL. */
export async function startHost({ repo, port, dataDir, logFile, hostFixtures = {}, clock, chromiumPath, trace = false, timeoutMs = 300_000, log = () => {} }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || FORBIDDEN_PORTS.has(port)) throw new Error(`Choose an unreserved port (received ${port}).`);
  if (await portBusy(port)) throw new Error(`Port ${port} is already in use. Stop whatever runs there first; the evals never kill unknown processes.`);
  const env = { ...process.env, DIFM_USER_DATA_DIR: dataDir, DIFM_DEV_PORT: String(port), DIFM_DEV_OPEN: '0', DIFM_REUSE_RENDERER: '0' };
  if (trace) env.DIFM_EVAL_FIXTURES = JSON.stringify(hostFixtures);
  delete env.DIFM_EVAL_AINSEP_COMPANION;
  delete env.DIFM_EVAL_CLOCK;
  const preload = [];
  if (clock) {
    if (!trace) throw new Error('Demo civil time requires the isolated local eval host.');
    env.TZ = clock.timeZone;
    if (chromiumPath) env.DIFM_CHROMIUM_PATH = chromiumPath;
    env.DIFM_EVAL_CLOCK = JSON.stringify(clock);
    preload.push('--import', path.join(repo, 'evals/fixtures/demo-clock-preload.mjs'));
  }
  if (trace && hostFixtures.ainsep) env.DIFM_EVAL_AINSEP_COMPANION = path.join(hostFixtures.ainsep.root, 'companion.json');
  const entry = trace ? path.join(repo, 'evals/fixtures/eval-host.mjs') : 'dist/web/web-host/index.js';
  const child = launch({ command: process.execPath, args: [...preload, '--disable-warning=ExperimentalWarning', entry], cwd: path.join(repo, 'apps', 'desktop'), env, logFile });
  log(`  app host PID ${child.pid}, data ${dataDir}`);
  try {
    await waitFor({ child, timeoutMs, logFile, what: 'The app host', log, test: ({ text }) => {
      if (!text.includes(`listening at http://localhost:${port}`)) return false;
      if (trace && !text.includes('[difm] Eval browser isolation active')) {
        throw new Error('Eval host did not confirm browser isolation. Build the current app before running evals.');
      }
      if (clock && !text.includes('[difm] Eval civil clock active')) throw new Error('Eval host did not install its civil clock.');
      return true;
    } });
  } catch (error) {
    await stopTree({ pid: child.pid, log });
    throw error;
  }
  return { pid: child.pid, url: `http://localhost:${port}` };
}

/** Stops a host and waits until its port is free again, so the next case can start on it. */
export async function stopHost({ host, port, log = () => {} }) {
  await stopTree({ pid: host?.pid, log });
  for (let i = 0; i < 40 && await portBusy(port); i++) await sleep(250);
}
