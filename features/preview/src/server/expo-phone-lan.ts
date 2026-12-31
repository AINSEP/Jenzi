import { spawn, type ChildProcess } from 'node:child_process';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ListenTcp, PreviewPortPlan } from './expo-host.ts';

// jini-first: glue — Jenzi's Expo startup stages are safe to attach to local incidents.
const phoneStartSteps = {
  network: 'Find phone preview LAN address (PHONE_LAN_UNAVAILABLE)',
  port: 'Reserve Metro port (PHONE_METRO_PORT_FAILED)',
  stage: 'Stage Expo source (PHONE_STAGE_FAILED)',
  board: 'Start the phone Board API (PHONE_BOARD_START_FAILED)',
  login: 'Check the Expo session (PHONE_EXPO_SESSION_FAILED)',
  metro: 'Start Expo Metro (PHONE_METRO_START_FAILED)',
  bundle: 'Check phone bundles (PHONE_BUNDLE_CHECK_FAILED)',
  share: 'Share the phone preview (PHONE_SHARE_FAILED)',
  running: 'Keep the phone preview running (PHONE_METRO_STOPPED)',
} as const;

// Keep the original error identity for bundle classification, cancellation, and existing UI copy.
const phoneStartFailures = new WeakMap<Error, keyof typeof phoneStartSteps>();

export function phoneStartStep(error: unknown): string {
  const stage = error instanceof Error ? phoneStartFailures.get(error) : undefined;
  return stage ? phoneStartSteps[stage] : 'Prepare the Expo session (PHONE_SESSION_PREPARE_FAILED)';
}

// Only locally constructed reasons may reach the incident log. Metro's own text can quote source and secrets.
class PhoneStartupError extends Error {
  readonly safeCause: string;

  constructor(message: string, safeCause: string) {
    super(message);
    this.safeCause = safeCause;
  }
}

export function phoneStartCause(error: unknown): string | undefined {
  return error instanceof PhoneStartupError ? error.safeCause : undefined;
}

export class PhoneBundleError extends PhoneStartupError {}

const loopback = '127.0.0.1';

export type PhoneBuild = {
  cwd: string; cli: string;
  cache?: string;
  board?: (req: IncomingMessage, res: ServerResponse, origin: string) => Promise<void>;
};

/**
 * The owner's Expo CLI login on this computer (`npx expo login` writes it to ~/.expo/state.json).
 * iPhone Expo Go only opens a manifest signed by the same Expo account, and only an online Expo CLI
 * that can see this login signs it.
 */
export function hostExpoLogin(home = homedir(), reporter?: Pick<ErrorReporter, 'record'>): { home: string } | undefined {
  try {
    const state = JSON.parse(readFileSync(join(home, '.expo', 'state.json'), 'utf8')) as { auth?: unknown };
    return state.auth && typeof state.auth === 'object' ? { home } : undefined;
  } catch (error) {
    // No file only means nobody signed in. The parser's own message would quote the file, so it is not kept.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      reporter?.record({ error: new Error('The saved Expo sign-in could not be read.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } }), step: 'Read the Expo sign-in', operation: 'jenzi.preview' });
    }
    return undefined;
  }
}

export const expiredLoginNotice = 'Your Expo sign-in on this Mac has expired. Run npx expo login, then reopen the phone preview.';

/**
 * Asks the staged Expo CLI itself whether the saved login still works (`expo whoami`, the standard check).
 * Only the CLI's own "Not logged in" answer counts as expired. A timeout or crash proves nothing, so it keeps the saved login.
 */
export function expoWhoami({ cli, home, cwd, signal, reporter }: { cli: string; home: string; cwd: string; signal: AbortSignal;
  reporter?: Pick<ErrorReporter, 'record'> }): Promise<'signed-in' | 'expired'> {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(process.execPath, [cli, 'whoami'], {
      cwd, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: cwd, CI: '1', EXPO_NO_TELEMETRY: '1',
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    });
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk) => { output = (output + chunk).slice(-2000); });
    let failed = false;
    const unchecked = (cause: unknown) => {
      if (failed || signal.aborted) return;
      failed = true;
      reporter?.record({ error: new Error('The Expo sign-in check did not finish.', { cause }), step: 'Check the Expo sign-in', operation: 'jenzi.preview' });
    };
    child.once('error', (error) => { unchecked(error); resolve('signed-in'); });
    child.once('close', (code, killed) => {
      const expired = /not logged in/i.test(output);
      // The CLI exits with an error when signed out, which is its answer and not a failure.
      if (!expired && code !== 0) unchecked({ exitCode: code ?? undefined, signal: killed ?? undefined });
      resolve(expired ? 'expired' : 'signed-in');
    });
  });
}

/** The computer's private Wi-Fi or Ethernet address, which the phone on the same network can reach. */
function lanAddress() {
  const entries = Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name))
    .flatMap(([, values]) => values ?? []);
  const address = entries.find((entry) => !entry.internal && entry.family === 'IPv4' &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address));
  if (!address) throw new PhoneStartupError('No local Wi-Fi address found. Connect this computer and your phone to the same Wi-Fi, then retry.',
    'No private IPv4 address was found on an eligible network interface.');
  return address.address;
}

function close(server: Server) {
  return new Promise<void>((resolve) => {
    if (!server.listening) { resolve(); return; }
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** A linked app's phone reads its Board at http://<lan-ip>:<port>/board while the phone preview runs. */
function boardServer(board: NonNullable<PhoneBuild['board']>, origin: () => string) {
  return createServer({ requestTimeout: 10_000 }, (req, res) => {
    if (req.url !== '/board') { res.writeHead(404).end(); return; }
    void board(req, res, origin()).catch(() => { if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); });
  });
}

export type MetroChild = Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>;

const bundlePlatforms = [{ platform: 'android', label: 'Android' }, { platform: 'ios', label: 'iPhone' }] as const;

/** Metro's error body is JSON with a message, or plain text. Keep one readable line of it. */
function metroError(body: string) {
  let message = body;
  try { message = (JSON.parse(body) as { message?: unknown }).message as string ?? body; } catch { /* Plain text. */ }
  const line = String(message).replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n')[0].slice(0, 300) || 'No diagnostic.';
  return line + missingCoreHint(line);
}

/**
 * A phone screen that imports core/ in an app that has none fails Metro with "Unable to resolve module ../../core/..." (Expo also prints Unable to resolve "../../core/..." from "...").
 * Say plainly that a missing core/ was never created, so the assistant moves the logic there instead of "restoring" it.
 */
export function missingCoreHint(line: string) {
  if (!/Unable to resolve\s+(?:module\s+)?["']?(?:\.{1,2}\/)+(?:[\w.-]+\/)*core(?:\/|["'\s:]|$)/.test(line)) return '';
  return ' If core/ does not exist in this app, it was never created and nothing was deleted, so do not try to restore it: '
    + 'move the shared rules and logic into core/ (plain TypeScript, no react-dom, react-native or expo imports) and write real React Native screens in mobile/src that import from it.';
}

/**
 * The bundle check before the QR: asks Metro for the Expo Go manifest of each OS, as Expo Go does, and fetches
 * the bundle it names. Both must compile. This proves the code bundles, not that it runs on a device.
 * @complexity Two manifest and two bundle requests, run one OS after the other so Metro shares its transform cache.
 */
export async function checkPhoneBundles({ metroOrigin, signal, recheck, metroFetch = fetch }: { metroFetch?: typeof fetch; metroOrigin: string; signal: AbortSignal; recheck?: boolean }) {
  for (const { platform, label } of bundlePlatforms) {
    const headers = { 'expo-platform': platform, 'expo-protocol-version': '0', accept: 'application/expo+json, application/json' };
    const manifest = await metroFetch(metroOrigin + '/', { headers, signal });
    const body = await manifest.text();
    if (!manifest.ok) throw new PhoneBundleError(`The ${label} bundle did not compile: ${metroError(body)}`,
      `Metro returned HTTP ${manifest.status} for the ${label} manifest.`);
    let url: URL;
    try {
      const launch = (JSON.parse(body) as { launchAsset: { url: string } }).launchAsset.url;
      url = new URL(launch);
    }
    catch { throw new PhoneStartupError(`Expo did not describe the ${label} bundle, so Jenzi could not check it.`,
      `Metro did not return a valid ${label} manifest.`); }
    // Expo advertises the LAN host for the phone. Jenzi fetches the same path from Metro on this computer.
    // A bundle request can consume a pending HMR delta. Metro keys graphs by resolver options,
    // so use a separate graph on recheck without changing the entry, exports or transform options.
    if (recheck) url.searchParams.set('resolver.jenziCheck', '1');
    const bundle = await metroFetch(metroOrigin + url.pathname + url.search, { headers, signal });
    const source = await bundle.text();
    if (!bundle.ok) throw new PhoneBundleError(`The ${label} bundle did not compile: ${metroError(source)}`,
      `Metro returned HTTP ${bundle.status} while compiling the ${label} bundle.`);
  }
}

/**
 * Runs Metro the normal Expo way, as `expo start --lan` does, and sends the exp://<lan-ip>:<port> URL that
 * Expo Go opens. Expo Go builds its other dev-server URLs from that bare host and port, so nothing sits in front of Metro.
 * The URL is sent only after the Android and iPhone bundles compile (see checkPhoneBundles).
 * Aborting the signal stops Metro and the linked Board route.
 */
export async function runPhonePreview({ metroFetch = fetch, signal, portPlan, listenTcp, send, stage, onMetro, onLog, clearCache, reporter, hostLogin = () => hostExpoLogin(undefined, reporter), verifyLogin = expoWhoami }: {
  metroFetch?: typeof fetch;
  clearCache?: boolean;
  reporter?: Pick<ErrorReporter, 'record'>;
  hostLogin?: () => { home: string } | undefined;
  verifyLogin?: (input: { cli: string; home: string; cwd: string; signal: AbortSignal; reporter?: Pick<ErrorReporter, 'record'> }) => Promise<'signed-in' | 'expired'>;
  signal: AbortSignal; portPlan: PreviewPortPlan; listenTcp: ListenTcp; send: (url: string, notice?: string, metroOrigin?: string) => void;
  onMetro?: (child: MetroChild) => void;
  /** Every chunk of Metro's output. Expo Go forwards the phone's console and red-box errors there. */
  onLog?: (chunk: string) => void;
  stage: (input: { signal: AbortSignal }) => Promise<PhoneBuild>;
}) {
  signal.throwIfAborted();
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  const reserve = createServer();
  let child: ReturnType<typeof spawn> | undefined;
  let exited: Promise<unknown> | undefined;
  const closeListeners: (() => Promise<void>)[] = [];
  async function resolveLogin(build: PhoneBuild) {
    const cwd = build.cwd;
    // Signed in: start Expo the normal way, online with the owner's own Expo home, so it signs the manifest for iPhone.
    // Not signed in: stay offline with an isolated home (Android, CI), so Expo never prompts or writes to the real one.
    // A saved login can be dead: ask Expo's own whoami, and treat an expired one like no login.
    const saved = hostLogin();
    const verdict = saved ? await verifyLogin({ cli: build.cli, home: saved.home, cwd, signal: lifetime, reporter }) : undefined;
    lifetime.throwIfAborted();
    const login = verdict === 'expired' ? undefined : saved;
    const notice = verdict === 'expired' ? expiredLoginNotice : undefined;
    const expoAccount = login
      ? { HOME: login.home }
      : { EXPO_OFFLINE: '1', __UNSAFE_EXPO_HOME_DIRECTORY: cwd + '/.expo-home' };
    return { notice, expoAccount };
  }

  function watchMetro(child: ChildProcess) {
    let log = '';
    for (const output of [child.stdout, child.stderr]) output?.on('data', (chunk) => { log = (log + chunk).slice(-4000); onLog?.(String(chunk)); });
    let exit = '';
    let metroStartCause = 'Metro did not become ready in time.';
    let stopped = 'Expo stopped';
    const exited = new Promise<void>((resolve) => {
      child.once('exit', (code, killed) => {
        const reason = killed ? 'Expo stopped on signal ' + killed : 'Expo exited with code ' + code;
        exit = ' (' + reason + '.)';
        stopped = reason;
        metroStartCause = reason + ' while starting Metro.';
        resolve();
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        exit = ' (Expo could not run: ' + (error.code ?? error.name) + '.)';
        metroStartCause = 'The Expo process could not start.';
        stopped = 'The Expo process failed';
        resolve();
      });
    }).then(() => stop.abort());
    return { exited, get log() { return log; }, get exit() { return exit; }, get metroStartCause() { return metroStartCause; },
      get stopped() { return stopped; } };
  }

  async function waitForMetro(metroPort: number, cwd: string, status: ReturnType<typeof watchMetro>) {
    const starting = AbortSignal.any([lifetime, AbortSignal.timeout(55_000)]);
    try {
      while (true) {
        starting.throwIfAborted();
        // CLI banners vary by Expo version. Metro's status response and both bundles establish readiness.
        const probe = await metroFetch(`http://${loopback}:${metroPort}/status`, { signal: starting, redirect: 'error' }).catch(() => undefined);
        if (probe?.ok) {
          if (await probe.text().catch(() => '') === 'packager-status:running') break;
        } else await probe?.body?.cancel().catch(() => {});
        await sleep(200, undefined, { signal: starting });
      }
    } catch {
      signal.throwIfAborted();
      const detail = status.log.replaceAll(cwd, '[preview]').split('\n').find((line) => /Error:|Failed|already running/i.test(line));
      throw new PhoneStartupError('Expo could not start the phone preview.'
        + (detail ? ' ' + detail.trim().slice(0, 240) : ' Close it and try again.') + status.exit, status.metroStartCause);
    }
    starting.throwIfAborted();
  }

  let step: keyof typeof phoneStartSteps = 'network';
  try {
    const lan = lanAddress();
    step = 'port';
    // Hold Metro's port until Expo CLI takes it, so another Jenzi service cannot claim it meanwhile.
    const metroLease = await portPlan.bind('Metro', {
      start: port => listenTcp(reserve, port, '0.0.0.0'),
      async stop() {
        await close(reserve);
        if (!child || child.exitCode !== null || child.signalCode !== null) return;
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(1200, undefined, { ref: false })]);
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
      },
    });
    closeListeners.push(metroLease.stop);
    const metroPort = metroLease.port;
    step = 'stage';
    const build = await stage({ signal: lifetime });
    lifetime.throwIfAborted();
    let boardApi: string | undefined;
    if (build.board) {
      step = 'board';
      const server = boardServer(build.board, () => boardApi!);
      const boardLease = await portPlan.bind('phone board', {
        start: port => listenTcp(server, port, lan),
        stop: () => close(server),
      });
      closeListeners.push(boardLease.stop);
      boardApi = 'http://' + lan + ':' + boardLease.port;
    }
    const cwd = build.cwd;
    step = 'login';
    const { notice, expoAccount } = await resolveLogin(build);
    step = 'metro';
    await close(reserve);
    lifetime.throwIfAborted();
    child = spawn(process.execPath, [build.cli, 'start', '--go', '--lan', '--port', String(metroPort), '--max-workers', '2',
      ...(clearCache ? ['--clear'] : [])], {
      cwd, env: { PATH: process.env.PATH, TMPDIR: cwd, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        // CI disables Metro's watcher. Keep stdin closed and check async imports before sharing the QR.
        ...expoAccount, EXPO_METRO_CACHE_OUTPUT_DIR: build.cache, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_METRO_LAZY: '1',
        // Generated TSX is transpiled by Metro. Do not let CLI start offer extra npm downloads.
        EXPO_NO_TYPESCRIPT_SETUP: '1',
        // Expo's documented override for the LAN address it advertises, so it matches the QR code.
        REACT_NATIVE_PACKAGER_HOSTNAME: lan,
        EXPO_PUBLIC_BOARD_API: boardApi,
      }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const status = watchMetro(child);
    exited = status.exited;
    onMetro?.(child);
    await waitForMetro(metroPort, cwd, status);
    step = 'bundle';
    // A first native bundle can take a minute or more on a cold Metro cache.
    await checkPhoneBundles({ metroFetch, metroOrigin: `http://${loopback}:${metroPort}`, signal: AbortSignal.any([lifetime, AbortSignal.timeout(180_000)]) })
      .catch((error: unknown) => {
        signal.throwIfAborted();
        if (lifetime.aborted) throw new PhoneStartupError('Expo stopped while Jenzi was checking the phone bundle.' + status.exit,
          'The Expo process stopped during the bundle check.');
        if (error instanceof DOMException && error.name === 'TimeoutError') {
          throw new PhoneStartupError('The phone bundle took too long to compile. Try again.', 'The bundle check timed out.');
        }
        throw error;
      });
    lifetime.throwIfAborted();
    step = 'share';
    send('exp://' + lan + ':' + metroPort, notice, 'http://' + loopback + ':' + metroPort);
    await new Promise<void>((resolve) => {
      if (lifetime.aborted) resolve();
      else lifetime.addEventListener('abort', () => resolve(), { once: true });
    });
    // Only the caller ends a shared preview. Otherwise Metro quit on its own, and returning would hide why.
    step = 'running';
    if (!signal.aborted) throw new PhoneStartupError('The phone preview stopped. Open it again.' + status.exit,
      status.stopped + ' after the QR was shared.');
  } catch (error) {
    if (error instanceof Error && !signal.aborted) phoneStartFailures.set(error, step);
    throw error;
  } finally {
    stop.abort();
    await Promise.all(closeListeners.map(closeListener => closeListener()));
  }
}
