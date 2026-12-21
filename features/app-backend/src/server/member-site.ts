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
export type WebApp = { script: string; style: string };
export type MemberHost = {
  bind(server: Server, host: string): Promise<{ port: number; stop(): Promise<void> }>;
  limiter: RateLimiter;
  report(error: unknown): void;
  /** The app's own production build, or null while it has no web page that builds. */
  readWebApp(id: string, signal: AbortSignal): Promise<WebApp | null>;
};

const scriptFree = "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
// Generated code runs here with the member's session, so it may only talk to this one address.
// data: covers the icons that the build inlines. Without worker-src 'none' the app could register
// its own script as a service worker and stand between the member and /signin.
const appPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'self'; worker-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const signIn = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Member sign in</title><main><h1>Member sign in</h1><form method="post" action="/signin">
<p><label>Email <input required name="email" type="email" autocomplete="username"></label></p>
<p><label>Password <input required name="password" type="password" maxlength="512" autocomplete="current-password"></label></p>
<button type="submit">Sign in</button></form></main></html>`;
const notReady = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>App not ready</title><main><h1>This app is not ready yet</h1><p>Its owner needs to save a web page that builds. Then reload this page.</p>
<form method="post" action="/signout"><button type="submit">Sign out</button></form></main></html>`;
const appPage = (style: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Web app</title>${style && '<link rel="stylesheet" href="/app.css">'}</head><body><div id="root"></div><script defer src="/app.js"></script></body></html>`;

/** Keep staff, member and sibling cookies on distinct hosts, including in a shared browser profile. */
export async function serveMembers(host: MemberHost, workspaceId: string, store: Store) {
  const auth = memberAccess(store.kernel, workspaceId);
  const { deps } = bindEntries({ workspaceId, ...store, ownerId: () => undefined });
  const cookie = 'jenzi_member_' + workspaceId;
  const closing = new AbortController();
  let build: Promise<WebApp | null> | undefined;
  const rebuild = () => build = host.readWebApp(workspaceId, closing.signal);
  const server = createServer({ requestTimeout: 15_000 }, (req, res) => {
    void handle(req, res).catch(error => {
      // Stopping local data cancels a build in progress. That is not a fault to record.
      if (!closing.signal.aborted) host.report(error);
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
  const setSession = (res: ServerResponse, token: string, expires: Date) => res.setHeader('Set-Cookie', serialize(cookie, token,
    { path: '/', httpOnly: true, sameSite: 'strict', secure: appUrl.startsWith('https:'), expires }));
  const redirect = (res: ServerResponse, location: string) => res.writeHead(303, { Location: location }).end();
  const html = (res: ServerResponse, body: string, status = 200) =>
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);

  const addressed = ({ host: requested, authorization, origin }: IncomingMessage['headers']) =>
    requested === address && !authorization && (!origin || origin === appUrl);
  const pages: Record<string, ((res: ServerResponse) => Promise<unknown>) | undefined> = {
    '/': servePage,
    '/app.js': res => serveAsset(res, 'text/javascript', 'script'),
    '/app.css': res => serveAsset(res, 'text/css', 'style'),
    '/api/records': serveRecords,
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', scriptFree);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const { headers, method } = req;
    const path = (req.url ?? '').split('?')[0]!;
    if (!addressed(headers)) return res.writeHead(403).end();
    const token = parse(headers.cookie ?? '')[cookie];
    if (method === 'POST') return submit(req, res, token);
    if (method !== 'GET') return res.writeHead(404).end();
    if (path === '/signin') {
      // The app page keeps the default opener policy. The difference cuts any window handle generated code holds on this page.
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      return html(res, signIn);
    }
    // Opening or reloading any other address is one of the app's own screens, so the app's page answers it.
    const page = pages[path] ?? (headers['sec-fetch-dest'] === 'document' ? servePage : undefined);
    if (!page) return res.writeHead(404).end();
    if (!await auth.current(token)) return page === servePage ? redirect(res, '/signin') : res.writeHead(401).end();
    return page(res);
  }

  /** Both forms change the session, so both require this page's exact Origin. */
  async function submit(req: IncomingMessage, res: ServerResponse, token?: string) {
    const { headers, url } = req;
    if (url !== '/signin' && url !== '/signout') return res.writeHead(404).end();
    if (headers.origin !== appUrl || headers['content-type'] !== 'application/x-www-form-urlencoded') return res.writeHead(403).end();
    if (url === '/signin') return signInMember(req, res);
    await auth.signOut(token);
    setSession(res, '', new Date(0));
    return redirect(res, '/signin');
  }

  async function signInMember(req: IncomingMessage, res: ServerResponse) {
    if (!(await host.limiter.check({ key: 'member:' + workspaceId })).allowed) return res.writeHead(429).end();
    const body = await readBoundedBody({ incoming: req }, { maxBytes: 8192 });
    if (!body.ok) {
      if (body.reason === 'too-large') return res.writeHead(413, { Connection: 'close' }).end();
      return res.destroy();
    }
    const form = new URLSearchParams(Buffer.from(body.bytes).toString('utf8'));
    const session = await auth.signIn(form.get('email') ?? '', form.get('password') ?? '');
    if (!session) return res.writeHead(401, { 'Content-Type': 'text/plain' }).end('Invalid email or password.');
    setSession(res, session.token, session.expires);
    return redirect(res, '/');
  }

  /** Each page load builds the saved source, so a reload shows the owner's latest save. */
  async function servePage(res: ServerResponse) {
    const app = await rebuild();
    if (!app) return html(res, notReady, 503);
    res.setHeader('Content-Security-Policy', appPolicy);
    return html(res, appPage(app.style));
  }

  async function serveAsset(res: ServerResponse, type: string, part: keyof WebApp) {
    const app = await (build ?? rebuild());
    if (!app) return res.writeHead(404).end();
    res.setHeader('Content-Security-Policy', appPolicy);
    return res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(app[part]);
  }

  async function serveRecords(res: ServerResponse) {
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
  return { appUrl, close() {
    closing.abort();
    return lease.stop();
  } };
}
