import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { parse, serialize } from 'cookie';
import type { RateLimiter } from '@jini-ai/core/contracts/server';
import { readBoundedBody } from '@jini-ai/http-kit/node-bridge';
import { memberAccess } from './auth.ts';
import { bindEntries } from './entries.ts';
import type { openAppStore } from './store.ts';

type Store = Awaited<ReturnType<typeof openAppStore>>;
export type MemberHost = {
  bind(server: Server, host: string): Promise<{ port: number; stop(): Promise<void> }>;
  limiter: RateLimiter;
  report(error: unknown): void;
};

const signIn = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Member sign in</title><main><h1>Member sign in</h1><form method="post" action="/signin">
<p><label>Email <input required name="email" type="email" autocomplete="username"></label></p>
<p><label>Password <input required name="password" type="password" maxlength="512" autocomplete="current-password"></label></p>
<button type="submit">Sign in</button></form></main></html>`;

/** Keep staff, member and sibling cookies on distinct hosts, including in a shared browser profile. */
export async function serveMembers(host: MemberHost, workspaceId: string, store: Store) {
  const auth = memberAccess(store.kernel, workspaceId);
  const { deps } = bindEntries({ workspaceId, ...store, ownerId: () => undefined });
  const cookie = 'jenzi_member_' + workspaceId;
  const server = createServer({ requestTimeout: 15_000 }, (req, res) => {
    void handle(req, res).catch(error => {
      host.report(error);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end('The app could not finish the request.');
    });
  });
  // Linux supports the entire loopback block. On hosts without aliases, use Chromium's
  // built-in *.localhost resolution and enforce the exact host at the listener.
  const bytes = randomBytes(3);
  let hostname = '127.' + [1 + bytes[0]! % 254, bytes[1], bytes[2]].join('.');
  const lease = await host.bind(server, hostname).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRNOTAVAIL') throw error;
    hostname = workspaceId + '.localhost';
    return host.bind(server, '127.0.0.1');
  });
  const address = hostname + ':' + lease.port;
  const appUrl = 'http://' + address;
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const { headers, url, method } = req;
    if (headers.host !== address || headers.authorization || (headers.origin && headers.origin !== appUrl)) return res.writeHead(403).end();
    if (method === 'GET' && url === '/signin') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(signIn);
    if (method === 'POST' && url === '/signin') {
      if (headers.origin !== appUrl || headers['content-type'] !== 'application/x-www-form-urlencoded') return res.writeHead(403).end();
      if (!(await host.limiter.check({ key: 'member:' + workspaceId })).allowed) return res.writeHead(429).end();
      const body = await readBoundedBody({ incoming: req }, { maxBytes: 8192 });
      if (!body.ok) {
        if (body.reason === 'too-large') return res.writeHead(413, { Connection: 'close' }).end();
        return res.destroy();
      }
      const form = new URLSearchParams(Buffer.from(body.bytes).toString('utf8'));
      const session = await auth.signIn(form.get('email') ?? '', form.get('password') ?? '');
      if (!session) return res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Invalid email or password.');
      return res.writeHead(303, { Location: '/', 'Set-Cookie': serialize(cookie, session.token,
        { path: '/', httpOnly: true, sameSite: 'strict', secure: appUrl.startsWith('https:'), expires: session.expires }) }).end();
    }
    if (method !== 'GET' || (url !== '/' && url !== '/api/records')) return res.writeHead(404).end();
    if (!await auth.current(parse(headers.cookie ?? '')[cookie])) {
      return url === '/' ? res.writeHead(303, { Location: '/signin' }).end() : res.writeHead(401).end();
    }
    if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end('<!doctype html><title>Member area</title><main><h1>Member area</h1><a href="/api/records">Published records</a></main>');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return pipeline(memberRecords(), res);
  }

  async function* memberRecords() {
    yield '{"records":[';
    const pageSize = 100;
    let separator = '';
    for (let offset = 0; ; offset += pageSize) {
      const rows = await deps.entryRepo.listPublishedForDisplay({ workspaceId,
        query: { type: 'records', where: [], sort: { by: 'published', dir: 'desc' }, limit: pageSize, offset } });
      for (const row of rows) {
        const quantity = (row.fieldsJson as { ext?: { site?: { quantity?: unknown } } } | null)?.ext?.site?.quantity;
        if (typeof quantity !== 'number' || !Number.isInteger(quantity)) throw new Error('Invalid published quantity.');
        yield separator + JSON.stringify({ title: row.title, quantity });
        separator = ',';
      }
      if (rows.length < pageSize) break;
    }
    yield ']}';
  }
  return { appUrl, close: lease.stop };
}
