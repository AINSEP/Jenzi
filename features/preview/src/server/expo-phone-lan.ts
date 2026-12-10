import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ListenTcp, PreviewPortPlan } from './expo-host.ts';

const loopback = '127.0.0.1';

export type PhoneBuild = {
  cwd: string; cli: string;
  board?: (req: IncomingMessage, res: ServerResponse, origin: string) => Promise<void>;
};

/** The computer's private Wi-Fi or Ethernet address, which the phone on the same network can reach. */
function lanAddress() {
  const entries = Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name))
    .flatMap(([, values]) => values ?? []);
  const address = entries.find((entry) => !entry.internal && entry.family === 'IPv4' &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address));
  if (!address) throw new Error('No local Wi-Fi address found. Connect this computer and your phone to the same Wi-Fi, then retry.');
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

/**
 * Runs Metro the normal Expo way, as `expo start --lan` does, and sends the exp://<lan-ip>:<port> URL that
 * Expo Go opens. Expo Go builds its other dev-server URLs from that bare host and port, so nothing sits in front of Metro.
 * Aborting the signal stops Metro and the linked Board route.
 */
export async function runPhonePreview({ signal, portPlan, listenTcp, send, stage, onMetro }: {
  signal: AbortSignal; portPlan: PreviewPortPlan; listenTcp: ListenTcp; send: (url: string) => void;
  onMetro?: (child: MetroChild) => void;
  stage: (input: { signal: AbortSignal }) => Promise<PhoneBuild>;
}) {
  signal.throwIfAborted();
  const lan = lanAddress();
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  const reserve = createServer();
  let board: Server | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  let exited: Promise<unknown> | undefined;
  const releases: (() => void)[] = [];
  try {
    // Hold Metro's port until Expo CLI takes it, so another Jenzi service cannot claim it meanwhile.
    const metroLease = await portPlan.bind('Metro', (port) => listenTcp(reserve, port, '0.0.0.0'));
    releases.push(metroLease.release);
    const metroPort = metroLease.port;
    const build = await stage({ signal: lifetime });
    lifetime.throwIfAborted();
    let boardApi: string | undefined;
    if (build.board) {
      const server = board = boardServer(build.board, () => boardApi!);
      const boardLease = await portPlan.bind('phone board', (port) => listenTcp(server, port, lan));
      releases.push(boardLease.release);
      boardApi = 'http://' + lan + ':' + boardLease.port;
    }
    await close(reserve);
    const cwd = build.cwd;
    child = spawn(process.execPath, [build.cli, 'start', '--go', '--lan', '--port', String(metroPort), '--max-workers', '2'], {
      cwd, env: { PATH: process.env.PATH, TMPDIR: cwd, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        CI: '1', EXPO_OFFLINE: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_METRO_LAZY: '1',
        // Generated TSX is transpiled by Metro. Do not let CLI start offer extra npm downloads.
        EXPO_NO_TYPESCRIPT_SETUP: '1',
        // Expo's documented override for the LAN address it advertises, so it matches the QR code.
        REACT_NATIVE_PACKAGER_HOSTNAME: lan, __UNSAFE_EXPO_HOME_DIRECTORY: cwd + '/.expo-home',
        EXPO_PUBLIC_BOARD_API: boardApi,
      }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    for (const output of [child.stdout, child.stderr]) output?.on('data', (chunk) => { log = (log + chunk).slice(-4000); });
    const started = child;
    exited = new Promise((resolve) => {
      started.once('exit', resolve);
      started.once('error', resolve);
    }).then(() => stop.abort());
    onMetro?.(child);
    const starting = AbortSignal.any([lifetime, AbortSignal.timeout(55_000)]);
    try {
      while (true) {
        starting.throwIfAborted();
        if (log.includes('Waiting on http')) {
          const probe = await fetch(`http://${loopback}:${metroPort}/status`, { signal: starting }).catch(() => undefined);
          if (probe?.ok && await probe.text() === 'packager-status:running') break;
        }
        await sleep(200, undefined, { signal: starting });
      }
    } catch {
      signal.throwIfAborted();
      const detail = log.replaceAll(cwd, '[preview]').split('\n').find((line) => /Error:|Failed|already running/i.test(line));
      throw new Error('Expo could not start the phone preview.' + (detail ? ' ' + detail.trim().slice(0, 240) : ' Close it and try again.'));
    }
    starting.throwIfAborted();
    send('exp://' + lan + ':' + metroPort);
    await new Promise<void>((resolve) => {
      if (lifetime.aborted) resolve();
      else lifetime.addEventListener('abort', () => resolve(), { once: true });
    });
  } finally {
    stop.abort();
    try {
      await Promise.all([close(reserve), board && close(board), (async () => {
        if (!child || child.exitCode !== null || child.signalCode !== null) return;
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(1200, undefined, { ref: false })]);
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
      })()]);
    } finally { for (const release of releases) release(); }
  }
}
