/**
 * Same-origin Admin development proxy for one Jenzi project daemon.
 *
 * Desktop starts the Admin Vite server once, then every project daemon forwards `/admin/*` to it.
 * The browser stays on the project's origin, matching Tovu's desktop contract and leaving `/api/*`
 * available to that project's own server when Jenzi replaces the current Admin mock transport.
 */
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';

import type { LocalNodeHttpExtension } from '@jini-ai/server';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export interface AdminRoutes {
  readonly extension: LocalNodeHttpExtension;
  readonly origin: string;
}

/** Accept only the loopback HTTP server Desktop owns; this must never become an arbitrary proxy. */
export function resolveAdminDevOrigin(raw: string | undefined): URL | null {
  const configured = raw?.trim();
  if (!configured) return null;

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error(`JENZI_ADMIN_DEV_URL is not a valid URL: ${configured}`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'http:' || !loopback) {
    throw new Error('JENZI_ADMIN_DEV_URL must be an http:// loopback URL');
  }
  return url;
}

/** Vite's configured base is `/admin/`; its bare `/admin` path does not serve the SPA shell. */
export function resolveAdminProxyPath(rawUrl: string): string {
  const queryAt = rawUrl.indexOf('?');
  const pathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
  return pathname === '/admin'
    ? `/admin/${queryAt === -1 ? '' : rawUrl.slice(queryAt)}`
    : rawUrl;
}

export function stripHopByHopHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const result: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP_HEADERS.has(name)) result[name] = value;
  }
  return result;
}

/** WHATWG URLs retain IPv6 brackets; Node's request API expects the bare address. */
export function resolveNodeRequestHostname(origin: URL): string {
  return origin.hostname.startsWith('[') && origin.hostname.endsWith(']')
    ? origin.hostname.slice(1, -1)
    : origin.hostname;
}

function requestOptions(origin: URL, req: { readonly method?: string; readonly headers: IncomingHttpHeaders; readonly url: string }) {
  return {
    hostname: resolveNodeRequestHostname(origin),
    port: origin.port,
    method: req.method,
    path: resolveAdminProxyPath(req.url),
    headers: { ...req.headers, host: origin.host },
  };
}

export function createAdminRoutes(input: { readonly devUrl: string }): AdminRoutes {
  const origin = resolveAdminDevOrigin(input.devUrl);
  if (origin === null) throw new Error('createAdminRoutes requires JENZI_ADMIN_DEV_URL');

  const extension: LocalNodeHttpExtension = (app) => {
    app.use(['/admin', '/admin/*'], (req, res) => {
      const upstream = httpRequest(
        requestOptions(origin, {
          method: req.method,
          headers: req.headers,
          url: req.originalUrl,
        }),
        (upstreamResponse) => {
          res.writeHead(
            upstreamResponse.statusCode ?? 502,
            stripHopByHopHeaders(upstreamResponse.headers),
          );
          upstreamResponse.pipe(res);
        },
      );
      upstream.on('error', (error) => {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        res
          .status(502)
          .type('text/plain')
          .send(`Jenzi Admin is unreachable at ${origin.origin}: ${error.message}`);
      });
      req.pipe(upstream);
    });
  };

  return { extension, origin: origin.origin };
}

function closePeerOnTermination(source: Socket, peer: Socket): void {
  const close = () => peer.destroy();
  source.on('end', close);
  source.on('close', close);
  source.on('error', close);
}

/** Forward Vite's `/admin/` HMR WebSocket, which never enters Express's request middleware. */
export function registerAdminUpgradeProxy(
  server: { on(event: 'upgrade', listener: (req: IncomingMessage, socket: Socket, head: Buffer) => void): unknown },
  devUrl: string,
): void {
  const origin = resolveAdminDevOrigin(devUrl);
  if (origin === null) return;

  server.on('upgrade', (req, clientSocket, head) => {
    const rawUrl = req.url ?? '/';
    let pathname: string;
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
      clientSocket.destroy();
      return;
    }
    // Installing any `upgrade` listener transfers responsibility for every upgrade request from
    // Node to this process. Leaving a non-Admin socket untouched keeps it open forever; fail it
    // promptly so site tooling can use its own direct/fallback HMR connection without a leak.
    if (pathname !== '/admin' && !pathname.startsWith('/admin/')) {
      clientSocket.destroy();
      return;
    }

    const upstream = httpRequest(requestOptions(origin, {
      method: req.method,
      headers: req.headers,
      url: rawUrl,
    }));
    upstream.on('upgrade', (response, upstreamSocket, upstreamHead) => {
      const headers = response.rawHeaders
        .reduce<string[]>((lines, value, index, values) => {
          if (index % 2 === 0) lines.push(`${value}: ${values[index + 1]}`);
          return lines;
        }, [])
        .join('\r\n');
      clientSocket.write(
        `HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? 'Switching Protocols'}\r\n${headers}\r\n\r\n`,
      );
      if (head.length > 0) upstreamSocket.write(head);
      if (upstreamHead.length > 0) clientSocket.write(upstreamHead);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
      closePeerOnTermination(upstreamSocket, clientSocket);
      closePeerOnTermination(clientSocket, upstreamSocket);
    });
    upstream.on('response', (response) => {
      clientSocket.end(`HTTP/1.1 ${response.statusCode ?? 502} ${response.statusMessage ?? 'Bad Gateway'}\r\n\r\n`);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
    upstream.end();
  });
}
