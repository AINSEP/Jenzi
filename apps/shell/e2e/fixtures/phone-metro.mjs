// A loopback-only Expo CLI process for the shell shards, which have no Expo installation.
// Use the websocket server already bundled with the pinned Playwright test installation.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const playwright = createRequire(import.meta.resolve('playwright/package.json'));
const { wsServer: WebSocketServer } = playwright('playwright-core/lib/utilsBundle');
const sockets = new WebSocketServer({ noServer: true, verifyClient });
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const origin = 'http://127.0.0.1:' + port;
const pages = new Map();
const inspectors = new Map();
const peers = new Map();
let nextId = 0;

// InspectorProxy.verifyClient rejects at upgrade time, before any CDP frames.
// This fixture accepts only the exact loopback origin Jenzi owns for this Metro.
let attempts = 0;
function verifyClient(info) {
  if (new URL(info.req.url, origin).pathname !== '/inspector/debug') return true;
  attempts++;
  const accepted = info.origin === origin && !(attempts <= 2 && existsSync('reject-inspector-twice'));
  appendFileSync('inspector-upgrades.jsonl', JSON.stringify({
    origin: info.origin ?? null, path: info.req.url, at: performance.now(), accepted,
  }) + '\n');
  if (!accepted) {
    console.error("ERROR Connection from DevTools failed to be established for origin '%s' and path '%s'. Was expecting origin: '%s', or origin hostname to be one of: localhost, 127.0.0.1, 0.0.0.0, [::]",
      info.origin, info.req.url, origin);
  }
  return accepted;
}

// @expo/cli 58.1.23 createMessageSocket.js and utils/socketMessages.js. Only two
// client broadcasts are allowed. Targeted requests use socket IDs from getpeers.
function messages(socket, url) {
  const key = 'socket#' + nextId++;
  peers.set(key, { socket, query: url.search.slice(1) || null });
  socket.on('close', () => peers.delete(key));
  socket.on('message', (bytes, binary) => {
    if (binary) return;
    const { version, target, method, params, id } = JSON.parse(String(bytes));
    if (version !== 2 || !method) return;
    if (target === 'server' && id && method === 'getpeers') {
      const result = {};
      for (const [peer, client] of peers) if (peer !== key) result[peer] = client.query;
      socket.send(JSON.stringify({ version, id, result }));
    } else if (target && peers.has(target)) {
      peers.get(target).socket.send(JSON.stringify({ version, method, params, id: id && { requestId: id, clientId: key } }));
    } else if (!target && id === undefined && ['reload', 'devMenu'].includes(method)) {
      for (const client of peers.values()) client.socket.send(String(bytes));
    }
  });
}

// RN 0.88 InspectorProxy builds the list from the device handshake and getPages reply.
// In particular it does not supply a synthetic platform field.
function device(socket, url) {
  const id = url.searchParams.get('device');
  const deviceName = url.searchParams.get('name');
  const debuggers = new Set();
  inspectors.set(id, debuggers);
  socket.on('message', bytes => {
    const { event, payload } = JSON.parse(String(bytes));
    if (event !== 'getPages') return;
    for (const page of payload) {
      const webSocketDebuggerUrl = 'ws://127.0.0.1:' + port + '/inspector/debug?device=' + id + '&page=' + page.id;
      pages.set(id, { id: id + '-' + page.id, deviceName, appId: page.app, title: page.title,
        description: page.description, type: 'node', webSocketDebuggerUrl,
        reactNative: { logicalDeviceId: id, capabilities: page.capabilities } });
    }
  });
  socket.on('close', () => {
    pages.delete(id);
    inspectors.delete(id);
    for (const client of debuggers) client.close();
  });
  socket.send(JSON.stringify({ event: 'getPages' }));
}

const http = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, origin);
  const json = value => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  if (pathname === '/status') return res.end('packager-status:running');
  if (pathname === '/' && req.headers['expo-platform']) {
    return json({ launchAsset: { url: origin + '/index.bundle?platform=' + req.headers['expo-platform'] } });
  }
  if (pathname === '/index.bundle') return res.end(readFileSync('src/App.tsx'));
  if (pathname === '/json/list' || pathname === '/json') return json([...pages.values()]);
  if (req.method === 'POST' && pathname === '/open-debugger') {
    const target = searchParams.get('target');
    if ([...pages.values()].some(page => page.id === target)) {
      appendFileSync('debugger.log', target + '\n');
      return res.writeHead(200).end();
    }
  }
  res.writeHead(404).end();
});
// Expo CLI 58 instantiateMetro registers plugin webSocketHandlers at these exact
// paths. Record only known public fixture fields, never raw logs or image bytes.
function plugin(socket, req, url) {
  const base = '/_expo/plugins/jenzi-phone';
  const route = url.pathname.slice(base.length);
  if (route === '/device') {
    socket.on('message', bytes => {
      const frame = JSON.parse(String(bytes));
      if (frame.type !== 'log' || frame.level !== 'error' || frame.message !== 'Missing trolley price') return;
      const receipt = { type: frame.type, level: frame.level, message: frame.message,
        hasStack: frame.stack?.includes('calculateSubtotal'), hasComponent: frame.componentStack?.includes('TrolleyScreen') };
      appendFileSync('bridge-receipts.jsonl', JSON.stringify(receipt) + '\n');
    });
  }
  const entry = resolve('modules/jenzi-phone/relay.cjs');
  // The standalone producer exercises the wire before the shell can accept it.
  if (!existsSync(entry)) return;
  const { webSocketHandlers } = createRequire(import.meta.url)(entry);
  webSocketHandlers[route](socket, new Request(origin + route, { headers: req.headers }));
}

http.on('upgrade', (req, stream, head) => {
  const url = new URL(req.url, origin);
  sockets.handleUpgrade(req, stream, head, socket => {
    if (url.pathname.startsWith('/_expo/plugins/jenzi-phone/')) return plugin(socket, req, url);
    if (url.pathname === '/message' && (!req.headers.origin || req.headers.origin === origin)) return messages(socket, url);
    if (url.pathname === '/inspector/device') return device(socket, url);
    const id = url.searchParams.get('device');
    const page = pages.get(id);
    if (url.pathname === '/inspector/debug' && page?.webSocketDebuggerUrl === 'ws://' + req.headers.host + req.url) {
      const clients = inspectors.get(id);
      clients.add(socket);
      socket.on('close', () => clients.delete(socket));
      // Load the test CDP endpoint before consuming the first debugger frame.
      return createRequire(import.meta.url)('./phone-runtime.mjs').installPhoneRuntime(socket, page, id === '123451' ? 'android' : 'ios');
    }
    socket.close();
  });
});
http.listen(port, '127.0.0.1', () => {
  writeFileSync('debugger.log', '');
  writeFileSync('inspector-upgrades.jsonl', '');
  console.log('Waiting on ' + origin);
});
