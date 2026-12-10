import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ListenTcp, PreviewPortPlan } from './expo-host.ts';

const loopback = '127.0.0.1';
export const phoneStopped = 'Phone preview stopped. Open a new QR code in Jenzi.';

export type PhoneBuild = {
  cwd: string; cli: string;
  board?: (req: IncomingMessage, res: ServerResponse, origin: string) => Promise<void>;
};

function ipv4(ip: string) {
  return ip.split('.').reduce((value, part) => (value << 8) | Number(part), 0);
}

function lanInterface() {
  const entries = Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name))
    .flatMap(([, values]) => values ?? []);
  const address = entries.find((entry) => !entry.internal && entry.family === 'IPv4' &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address));
  if (!address) throw new Error('No local Wi-Fi address found. Connect this computer and your phone to the same Wi-Fi, then retry.');
  const mask = ipv4(address.netmask);
  const subnet = ipv4(address.address) & mask;
  return { address: address.address, allows: (ip: string | undefined) => Boolean(ip) && (ipv4(ip!) & mask) === subnet };
}

function close(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (part) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[part]!);
}

function landingPage(name: string, landing: string, revision: string) {
  const title = 'Try ' + name + ' on your phone';
  const url = new URL(landing);
  const launch = 'exp://' + url.host + url.pathname + '?__expo_url=' + encodeURIComponent(landing);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}
body{margin:0;background:#f5f6fa;color:#20243a}main{max-width:30rem;margin:0 auto;padding:2rem 1.25rem}
article{padding:1.4rem;background:white;border:1px solid #e3e4ef;border-radius:1rem}
h1{margin:.25rem 0 .6rem;font-size:1.8rem;line-height:1.15;overflow-wrap:anywhere}h2{font-size:1rem;margin:0 0 .4rem}
p{margin:0 0 .85rem}.eyebrow{font-size:.78rem;font-weight:750;text-transform:uppercase;letter-spacing:.09em;color:#4e4088}
ol{margin:1.25rem 0;padding-left:1.3rem}li{margin:0 0 1.2rem;padding-left:.2rem}
a{color:#43318a}a+a{margin-left:.8rem}.open{display:inline-block;background:#504093;color:white;padding:.55rem .95rem;border-radius:.65rem;font-weight:650;text-decoration:none}
.help{border-top:1px solid #e3e4ef;padding-top:.9rem;font-size:.9rem}.help p:last-child{margin-bottom:0}
@media(prefers-color-scheme:dark){body{background:#171925;color:#f4f1ff}article{background:#222537;border-color:#3a3e56}.eyebrow,a{color:#c9baff}.open{background:#c4b5ff;color:#221842}.help{border-color:#3a3e56}}
</style></head><body><main><article>
<div class="eyebrow">Jenzi · Local preview · Expo SDK ${escapeHtml(revision)}</div>
<h1>${escapeHtml(title)}</h1>
<p>Stay on the same Wi-Fi as the computer running Jenzi. Keep the QR open there while you try the app.</p>
<ol><li><h2>Install Expo Go</h2><a href="https://apps.apple.com/app/expo-go/id982107779" target="_blank" rel="noopener noreferrer">App Store</a><a href="https://play.google.com/store/apps/details?id=host.exp.exponent" target="_blank" rel="noopener noreferrer">Google Play</a></li>
<li><h2>Return here and open the app</h2><a class="open" href="${escapeHtml(launch)}">Open in Expo Go</a></li></ol>
<div class="help">
<p>Android can use this preview without an Expo account. A physical iPhone requires Expo Go and Expo CLI to be signed in to the same Expo account. Jenzi does not sign in, so use Android for this account-free preview.</p>
<p>If it won't load, check Wi-Fi and any local network permissions. Allow incoming connections for Jenzi or Node if macOS asks. If the QR panel was closed or Jenzi quit, reopen it and scan the new code.</p>
</div></article></main></body></html>`;
}

function assetPath(path: string) {
  if (!/\.(?:png|jpe?g|gif|webp|avif|bmp|ttf|otf|mp[34]|wav|m4a|aac|pdf)$/i.test(path)) return false;
  return path.split('/').every((part) => /^[\w.@+()\[\] -]+$/.test(part) && part !== '..' && part !== '.');
}

function metroPath(path: string, query: string) {
  if (path === 'index.bundle' || path === '.expo/.virtual-metro-entry.bundle') return true;
  if (path === 'assets/') {
    // Expo SDK 58 puts native asset paths here. RN appends a second "?" with the platform.
    const asset = new URLSearchParams(query).get('unstable_path')?.split('?')[0].replace(/^\.\//, '');
    return Boolean(asset && assetPath(asset));
  }
  return path.startsWith('assets/') && assetPath(path.slice('assets/'.length));
}

/**
 * Expo CLI keeps only the host and port of EXPO_PACKAGER_PROXY_URL, and with a Forwarded host it writes
 * URLs relative to the server root. Expo Go then asks for /index.bundle, which the gateway must refuse.
 * So the gateway owns the manifest URLs: every URL on this origin gets the secret prefix.
 */
export function prefixManifestUrls(manifest: unknown, origin: string, prefix: string): unknown {
  const fix = (value: string) => {
    if (!URL.canParse(value, origin + prefix)) return value;
    const url = new URL(value, origin + prefix);
    if (url.origin !== origin) return value;
    if (!url.pathname.startsWith(prefix)) url.pathname = prefix + url.pathname.slice(1);
    return url.href;
  };
  const walk = (node: unknown, key: string): unknown => {
    if (typeof node === 'string') return key === 'url' || key.endsWith('Url') ? fix(node) : node;
    if (Array.isArray(node)) return node.map((item) => walk(item, ''));
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(Object.entries(node).map(([name, value]) => [name, walk(value, name)]));
  };
  return walk(manifest, '');
}

/** Rewrites a JSON manifest, or the manifest part of Expo Go's multipart/mixed reply. */
export function prefixManifestBody(body: string, type: string, origin: string, prefix: string) {
  const rewrite = (json: string) => JSON.stringify(prefixManifestUrls(JSON.parse(json), origin, prefix));
  const boundary = /^multipart\/mixed\b.*?;\s*boundary="?([^";]+)"?/i.exec(type)?.[1];
  if (!boundary) return rewrite(body);
  const delimiter = '--' + boundary;
  return body.split(delimiter).map((part, index) => {
    const head = part.indexOf('\r\n\r\n');
    const end = part.lastIndexOf('\r\n');
    if (index === 0 || part.startsWith('--') || head < 0 || end <= head || !/\bname="manifest"/i.test(part.slice(0, head))) return part;
    const json = rewrite(part.slice(head + 4, end));
    const headers = part.slice(0, head).replace(/\r\ncontent-length:[^\r\n]*/i, '\r\nContent-Length: ' + Buffer.byteLength(json));
    return headers + '\r\n\r\n' + json + part.slice(end);
  }).join(delimiter);
}

async function readText(stream: IncomingMessage, limit = 4 << 20) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('The Expo manifest is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type Rewrite = (body: string, type: string) => string;

function proxyMetro(req: IncomingMessage, res: ServerResponse, path: string, authority: string, port: number, signal: AbortSignal,
  rewrite?: Rewrite) {
  const headers: Record<string, string | string[]> = { host: authority, forwarded: `host="${authority}";proto=http` };
  // A rewritten manifest cannot keep a signature, so the manifest is never asked to be signed. Jenzi is never signed in anyway.
  const passOn = rewrite ? ['accept', 'expo-platform', 'expo-protocol-version', 'user-agent']
    : ['accept', 'expo-platform', 'expo-protocol-version', 'expo-expect-signature', 'user-agent', 'range'];
  for (const name of passOn) {
    const value = req.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  const method = rewrite ? 'GET' : req.method;
  const upstream = request({ hostname: loopback, port, path, method, headers, signal }, (reply) => {
    if (res.destroyed) { reply.destroy(); return; }
    const copy = rewrite ? ['content-type', 'expo-protocol-version', 'expo-sfv-version']
      : ['content-type', 'content-range', 'expo-protocol-version', 'expo-sfv-version', 'expo-signature'];
    for (const name of copy) {
      const value = reply.headers[name];
      if (value !== undefined) res.setHeader(name, value);
    }
    if (!rewrite) {
      res.writeHead(reply.statusCode ?? 502);
      void pipeline(reply, res).catch(() => res.destroy());
      return;
    }
    void readText(reply).then((body) => {
      const status = reply.statusCode ?? 502;
      const out = status === 200 ? rewrite(body, String(reply.headers['content-type'] ?? '')) : body;
      if (!res.destroyed) res.writeHead(status, { 'Content-Length': Buffer.byteLength(out) }).end(out);
    }).catch(() => {
      if (!res.headersSent && !res.destroyed) res.writeHead(502).end('Expo sent a manifest Jenzi could not read.');
      else res.destroy();
    });
  });
  res.once('close', () => upstream.destroy());
  upstream.on('error', () => {
    if (!res.headersSent && !res.destroyed) res.writeHead(503).end(phoneStopped);
    else res.destroy();
  });
  upstream.end();
}

export type MetroChild = Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>;

/** Only this listener binds to the LAN. Metro remains loopback-only and gets an allowlisted path. */
export async function runPhonePreview({ signal, name, sdk, portPlan, listenTcp, send, stage, onMetro }: {
  signal: AbortSignal; name: string; sdk: string; portPlan: PreviewPortPlan; listenTcp: ListenTcp; send: (url: string) => void;
  onMetro?: (child: MetroChild) => void;
  stage: (input: { prefix: string; origin: string; signal: AbortSignal }) => Promise<PhoneBuild>;
}) {
  signal.throwIfAborted();
  const lan = lanInterface();
  const prefix = '/phone/' + randomBytes(24).toString('hex') + '/';
  let port = 0, metroPort = 0, build: PhoneBuild | undefined, ready = false;
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  const gateway = createServer({ requestTimeout: 10_000 }, (req, res) => {
    const authority = lan.address + ':' + port;
    const origin = 'http://' + authority;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Expo Go drops the exp:// link's trailing slash, so /phone/<secret> and /phone/<secret>?… mean the root.
    const raw = req.url ?? '';
    const bare = prefix.slice(0, -1);
    const path = raw === bare || raw.startsWith(bare + '?') ? prefix + raw.slice(bare.length) : raw;
    if (!ready || lifetime.aborted || !lan.allows(req.socket.remoteAddress) || req.headers.host !== authority) {
      res.writeHead(404).end();
      return;
    }
    // Expo Go checks http://<host:port>/status before loading. Answer it here; Metro is not reached.
    if (path === '/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('packager-status:running');
      return;
    }
    if (!path.startsWith(prefix)) { res.writeHead(404).end(); return; }
    // Manifest URLs are rewritten to carry the prefix. No shell or dev-tools routes are forwarded.
    const split = path.indexOf('?');
    const query = split < 0 ? '' : path.slice(split);
    const encoded = path.slice(prefix.length, split < 0 ? undefined : split);
    let target: string;
    try { target = decodeURIComponent(encoded); } catch { res.writeHead(404).end(); return; }
    if (target === 'board' && !query && build?.board) {
      void build.board(req, res, origin).catch(() => { if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    if (!target) {
      const platform = req.headers['expo-platform'] ?? new URLSearchParams(query).get('platform');
      if (platform === 'ios' || platform === 'android') {
        proxyMetro(req, res, '/?platform=' + platform, authority, metroPort, lifetime,
          (body, type) => prefixManifestBody(body, type, origin, prefix));
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" })
          .end(landingPage(name, origin + prefix, sdk));
      }
    } else if (metroPath(target, query)) {
      proxyMetro(req, res, '/' + encoded + query, authority, metroPort, lifetime);
    } else res.writeHead(404).end();
  });
  let cleanup = () => Promise.resolve();
  let releaseGateway: (() => void) | undefined;
  try {
    const gatewayLease = await portPlan.bind('phone gateway', (port) => listenTcp(gateway, port, lan.address));
    port = gatewayLease.port;
    releaseGateway = gatewayLease.release;
    lifetime.throwIfAborted();
    const reserve = createServer();
    const metroLease = await portPlan.bind('Metro', (port) => listenTcp(reserve, port, loopback));
    metroPort = metroLease.port;
    const origin = 'http://' + lan.address + ':' + port;
    let child: ReturnType<typeof spawn> | undefined;
    let exited: Promise<unknown> | undefined;
    cleanup = async () => {
      try {
        await close(reserve);
        if (!child || child.exitCode !== null || child.signalCode !== null) return;
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(1200, undefined, { ref: false })]);
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
      } finally { metroLease.release(); }
    };
    build = await stage({ prefix, origin, signal: lifetime });
    lifetime.throwIfAborted();
    await close(reserve);
    const cwd = build.cwd;
    child = spawn(process.execPath, [build.cli, 'start', '--go', '--localhost', '--port', String(metroPort), '--max-workers', '2'], {
      cwd, env: { PATH: process.env.PATH, TMPDIR: cwd, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        CI: '1', EXPO_OFFLINE: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_METRO_LAZY: '1',
        // Generated TSX is transpiled by Metro. Do not let CLI start offer extra npm downloads.
        EXPO_NO_TYPESCRIPT_SETUP: '1',
        EXPO_PACKAGER_PROXY_URL: origin, __UNSAFE_EXPO_HOME_DIRECTORY: cwd + '/.expo-home',
        EXPO_PUBLIC_BOARD_API: build.board ? origin + prefix.slice(0, -1) : undefined,
      }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    for (const output of [child.stdout, child.stderr]) output?.on('data', (chunk) => { log = (log + chunk).slice(-4000); });
    exited = new Promise((resolve) => {
      child!.once('exit', resolve);
      child!.once('error', resolve);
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
    ready = true;
    send(origin + prefix);
    await new Promise<void>((resolve) => {
      if (lifetime.aborted) resolve();
      else lifetime.addEventListener('abort', () => resolve(), { once: true });
    });
  } finally {
    stop.abort();
    await Promise.all([close(gateway).finally(releaseGateway), cleanup()]);
  }
}
