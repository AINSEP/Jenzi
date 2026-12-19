import { randomUUID } from 'node:crypto';
import { phoneBridgeClient } from './phone-bridge-client.ts';

// Expo CLI 58 discovers devtools plugins under the app's modules directory.
// It owns the upgrade path, websocket servers, port and Metro shutdown.
function relay(publicKey: string, session: string) {
  return String.raw`const { randomUUID, verify } = require('node:crypto');
const devices = new Map();
let host;
const send = (socket, frame) => {
  if (socket?.readyState !== 1 || socket.bufferedAmount > 5400000) return false;
  socket.send(JSON.stringify(frame));
  return true;
};
function read(bytes, limit) {
  if (bytes.length > limit) return;
  try { return JSON.parse(String(bytes)); } catch { return; }
}
function attachHost(socket) {
  socket.on('error', () => socket.terminate());
  const peer = socket._socket?.remoteAddress;
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) return socket.terminate();
  const challenge = randomUUID();
  const timeout = setTimeout(() => socket.terminate(), 3000);
  socket.on('close', () => {
    clearTimeout(timeout);
    if (host === socket) host = undefined;
  });
  socket.once('message', bytes => {
    const proof = read(bytes, 256)?.proof;
    if (typeof proof !== 'string' || !verify(null, Buffer.from(challenge), ${JSON.stringify(publicKey)}, Buffer.from(proof, 'base64'))) {
      return socket.terminate();
    }
    clearTimeout(timeout);
    host?.terminate();
    host = socket;
    send(host, { type: 'ready' });
    for (const device of devices.values()) {
      if (device.hello) send(host, device.hello);
      for (const frame of device.logs.splice(0)) send(host, frame);
    }
    socket.on('message', data => {
      const request = read(data, 256);
      if (host !== socket || request?.type !== 'capture' || typeof request.id !== 'string') return;
      const device = devices.get(request.target);
      if (device?.hello) send(device.socket, { type: 'capture', id: request.id });
    });
  });
  send(socket, { challenge });
}
function attachDevice(socket) {
  socket.on('error', () => socket.terminate());
  if (devices.size >= 12) return socket.terminate();
  const id = randomUUID();
  const device = { socket, logs: [] };
  const timeout = setTimeout(() => socket.terminate(), 5000);
  devices.set(id, device);
  socket.on('close', () => {
    clearTimeout(timeout);
    devices.delete(id);
    if (device.hello) send(host, { type: 'disconnect', id });
  });
  socket.on('message', bytes => {
    const frame = read(bytes, 5400000);
    if (!device.hello) {
      if (frame?.type !== 'hello' || frame.session !== ${JSON.stringify(session)}
          || !['android', 'ios'].includes(frame.platform) || typeof frame.name !== 'string') {
        return socket.close(1008);
      }
      clearTimeout(timeout);
      device.hello = { type: 'connect', id, name: frame.name.slice(0, 120), platform: frame.platform,
        peerAddress: socket._socket?.remoteAddress };
      send(host, device.hello);
    } else if (frame?.type === 'log' && bytes.length <= 64000
        && ['log', 'warn', 'error'].includes(frame.level) && typeof frame.message === 'string') {
      const event = { type: 'log', id, level: frame.level, message: frame.message,
        stack: typeof frame.stack === 'string' ? frame.stack : '',
        componentStack: typeof frame.componentStack === 'string' ? frame.componentStack : '' };
      if (!send(host, event)) {
        if (device.logs.length === 24) device.logs.shift();
        device.logs.push(event);
      }
    } else if (frame?.type === 'capture' && typeof frame.id === 'string' && frame.id.length === 36) {
      send(host, { type: 'capture', id: frame.id, target: id, data: typeof frame.data === 'string' ? frame.data : undefined });
    }
  });
}
exports.webSocketHandlers = { '/host': attachHost, '/device': attachDevice };
`;
}

/** Match Expo's native manifest entry, including Router. Metro only runs startup
 * modules already in its graph, so explicitly import both modules in the wrapper. */
export const bridgeMetro = `
if (config.server && config.server.rewriteRequestUrl) {
  const { resolveEntryPoint, convertEntryPointToRelative } = require('@expo/config/paths');
  const rewrite = config.server.rewriteRequestUrl;
  const wrapper = resolve(__dirname, 'jenzi-phone-entry.js');
  const entry = platform => resolveEntryPoint(__dirname, { platform });
  const bundle = file => '/' + convertEntryPointToRelative(__dirname, file) + '.bundle';
  config.server.rewriteRequestUrl = request => {
    const rewritten = rewrite(request);
    const url = new URL(rewritten, 'http://localhost');
    const platform = url.searchParams.get('platform');
    if (!['ios', 'android'].includes(platform) || url.searchParams.get('dev') === 'false'
        || !url.pathname.endsWith('.bundle') || decodeURI(url.pathname) !== bundle(entry(platform))) return rewritten;
    url.pathname = bundle(wrapper);
    return rewritten.startsWith('/') ? url.pathname + url.search : url.href;
  };
  const upstreamPhone = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (context.originModulePath === wrapper && name === 'jenzi-original-entry') {
      return { type: 'sourceFile', filePath: entry(platform) };
    }
    return upstreamPhone(context, name, platform);
  };
}
`;

export function bridgeFiles(face: string, publicKey: string) {
  const plugin = face + 'modules/jenzi-phone/';
  const session = randomUUID();
  return {
    [face + 'jenzi-phone-dev.js']: phoneBridgeClient(session),
    [face + 'jenzi-phone-entry.js']: "require('./jenzi-phone-dev.js');\nrequire('jenzi-original-entry');\n",
    [plugin + 'package.json']: JSON.stringify({ name: 'jenzi-phone', version: '1.0.0', private: true }),
    [plugin + 'expo-module.config.json']: JSON.stringify({ platforms: ['devtools'],
      devtools: { serverEntryPoint: './relay.cjs', bannerTitle: false } }),
    [plugin + 'relay.cjs']: relay(publicKey, session),
  };
}
