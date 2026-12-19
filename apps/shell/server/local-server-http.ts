import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readBoundedBody } from '@jini-ai/http-kit/node-bridge';
import { listenTcp, type PortPlan } from './port-plan.ts';

const maxBody = 64 * 1024;
const mediaType = (value: unknown) => typeof value === 'string' && value.split(';')[0].trim().toLowerCase() === 'application/json'
  ? 'application/json' : 'text/plain';

/** A capability URL at a separate origin. The worker gets neither the URL secret nor
 * raw headers, and cannot set cookies, issue redirects or serve executable content. */
export async function openLocalListener(portPlan: PortPlan, host: string,
  send: (frame: Record<string, unknown>) => void, fail: () => void) {
  const prefix = '/' + randomBytes(32).toString('base64url');
  const pending = new Map<string, ServerResponse>();
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000, maxHeaderSize: 8192 }, (req, res) => {
    void route(req, res).catch(() => res.destroy());
  });
  server.maxConnections = 40;
  server.setTimeout(12_000, socket => socket.destroy());
  server.on('upgrade', (_, socket) => socket.destroy());
  server.on('connect', (_, socket) => socket.destroy());

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = req.url ?? '';
    if (req.headers.host !== req.socket.localAddress + ':' + req.socket.localPort ||
        !url.startsWith(prefix) || !['', '/', '?'].includes(url.charAt(prefix.length)) ||
        (req.headers.origin !== undefined && req.headers.origin !== 'null')) {
      return res.writeHead(404).end();
    }
    // The preview iframe has an opaque origin. Grant only credentialless reads of this capability.
    if (req.headers.origin === 'null') res.setHeader('Access-Control-Allow-Origin', 'null');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (req.method === 'OPTIONS') return res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type',
    }).end();
    if (req.method !== 'GET' && req.method !== 'POST') return res.writeHead(405).end();
    const result = await readBoundedBody({ incoming: req }, { maxBytes: maxBody });
    if (res.destroyed) return;
    if (!result.ok) {
      if (result.reason === 'too-large') return res.writeHead(413, { Connection: 'close' }).end();
      return res.destroy();
    }
    const body = Buffer.from(result.bytes).toString('utf8');
    const requestId = randomUUID();
    pending.set(requestId, res);
    const timeout = setTimeout(fail, 8000);
    res.once('close', () => { clearTimeout(timeout); pending.delete(requestId); });
    const path = url.slice(prefix.length);
    send({ type: 'request', requestId, method: req.method, path: path.startsWith('/') ? path : '/' + path,
      body, contentType: mediaType(req.headers['content-type']) });
  }

  const { port, stop } = await portPlan.bind('local app server', {
    start: port => listenTcp(server, port, host),
    stop: () => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  });
  server.on('error', fail);
  const origin = 'http://' + host + ':' + port;
  return {
    origin, url: origin + prefix,
    respond({ requestId, status, body, contentType }: Record<string, unknown>) {
      if (typeof requestId !== 'string' || typeof status !== 'number' || !Number.isInteger(status) ||
          status < 200 || status > 599 || (status >= 300 && status < 400) ||
          typeof body !== 'string' || Buffer.byteLength(body) > maxBody) return false;
      const res = pending.get(requestId);
      if (!res) return false;
      pending.delete(requestId);
      res.writeHead(status, { 'Content-Type': mediaType(contentType) + '; charset=utf-8' }).end(body);
      return true;
    },
    close: stop,
  };
}
