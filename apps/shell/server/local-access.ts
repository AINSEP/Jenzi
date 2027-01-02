import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { lstat, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { confirm, execute, InMemoryTokenStore, plan, type GatewayDeps } from '@jini-ai/core/gated-mutations';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { createPluginAssetMounts } from './plugin-assets.ts';
import { isMcpSignInPath, isMcpSignInReturnPath } from './mcp-sign-in-paths.ts';

type Mode = 'open' | 'locked';
type AskOwner = (card: { title: string; description: string; binding: Record<string, string> }) => Promise<'confirm' | 'deny'>;
type Access = { mode: Mode };
export interface LocalAccessPolicy {
  pluginAssets: Pick<ReturnType<typeof createPluginAssetMounts>, 'forPlugin' | 'revoke'>;
  get(): Access;
  set(mode: unknown, signal: AbortSignal, ask?: AskOwner): Promise<Access>;
  admit(request: IncomingMessage, upgrade?: boolean): { status: 200 | 302 | 403 | 415; launcher: boolean; location?: string };
  sessionHeaders(): Record<string, string>;
  /** Adds a 10 minute pass to an MCP sign-in link, so the default browser can open it without a session. */
  signInLink(url: string): string;
  ownerSession(response: ServerResponse): Access & { mcpToken?: string };
}

const secret = () => randomBytes(32).toString('base64url');
function matches(value: unknown, expected: string) {
  if (typeof value !== 'string') return false;
  const bytes = Buffer.from(value);
  return bytes.length === expected.length && timingSafeEqual(bytes, Buffer.from(expected));
}

function jsonRequired(request: IncomingMessage, path: string) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method ?? '')) return false;
  // Attachments and design uploads stream binary data. Bodyless operations
  // (e.g. deleting a credential) have no JSON document to decode.
  if (path === '/api/attachments' || path === '/api/design/asset' || path === '/api/design/capture' || path === '/api/design/preview-shot') return false;
  return path === '/api/tools/call' || !!request.headers['transfer-encoding'] || Number(request.headers['content-length']) > 0;
}

// Headers the decision below reads. Each may appear once, as in Jini's http-kit/local-access.
const decidingHeaders = new Set(['host', 'origin', 'authorization', 'cookie', 'content-type', 'x-jenzi-session',
  'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest']);
function repeatsDecidingHeader({ rawHeaders = [] }: Partial<Pick<IncomingMessage, 'rawHeaders'>>) {
  const names = rawHeaders.filter((_, index) => index % 2 === 0).map(name => name.toLowerCase()).filter(name => decidingHeaders.has(name));
  return new Set(names).size !== names.length;
}

/**
 * App-local: Jini's http-kit/local-access does not yet cover signed MCP sign-in links, the redirect from another loopback
 * name, removing other launches' session cookies, or plugin frames mounted under a one-time path.
 */
export async function localAccessPolicy(dataDir: string, origin: string, ownerId: string,
  { scopedWorkspace = false }: { scopedWorkspace?: boolean } = {}): Promise<LocalAccessPolicy> {
  const { host, port } = new URL(origin);
  const filePath = join(dataDir, 'local-access.json');
  // Presence is the latch. Editing the document to say "open" cannot redeem
  // approval, even after restart. Only the confirmed mutation removes it.
  const exists = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  let mode: Mode = exists ? 'locked' : 'open';
  const launcherKey = secret();
  const pluginAssets = createPluginAssetMounts();
  const cookieName = 'jenzi_session_' + port;
  let cookie = secret();
  let mcpToken = secret();
  let revision = randomUUID();
  let changing = false;
  const get = () => ({ mode });

  const linkKey = secret();
  const linkPass = (path: string, expires: string) => expires + '.' + createHmac('sha256', linkKey).update(expires + ' ' + path).digest('base64url');
  const signedLink = (url: string, path: string) => {
    const pass = new URL(url, origin).searchParams.get('pass') ?? '';
    const expires = pass.split('.', 1)[0]!;
    return Number(expires) > Date.now() && matches(pass, linkPass(path, expires));
  };

  async function commit(next: Mode, signal: AbortSignal, expected: string) {
    signal.throwIfAborted();
    if (changing || revision !== expected) throw new ToolInputError({ message: 'Local access changed. Check the setting again.' });
    changing = true;
    try {
      if (next === 'locked') await writeJsonFileAtomicAsync({ filePath, data: { mode: next } }, { mode: 0o600 });
      else await unlink(filePath);
      revision = randomUUID();
      pluginAssets.reset();
      cookie = secret();
      mcpToken = secret();
      mode = next;
      return get();
    } finally { changing = false; }
  }

  async function set(next: unknown, signal: AbortSignal, ask?: AskOwner) {
    if (next !== 'locked' && next !== 'open') throw new ToolInputError({ message: 'Choose open or locked local access.' });
    if (next === mode) return get();
    if (next === 'locked') return commit(next, signal, revision);
    if (!ask) throw new ToolInputError({ message: 'Unlock local access from an owner confirmation card.' });

    // Bind one card and one redemption to this installation's current lock.
    const deps: GatewayDeps = {
      clock: { nowMs: Date.now }, idGen: { newId: randomUUID }, ttlSeconds: 90, generateToken: secret,
      tokens: new InMemoryTokenStore({}),
      authorize: async () => ({ allowed: false, reason: 'Instance setting' }),
      authorizeInstance: async ({ principalId }) => ({ allowed: principalId === ownerId, reason: 'Local owner' }),
    };
    const hooks = {
      scopeKind: 'instance' as const, scopeId: 'jenzi', domain: 'local-access',
      readPermission: 'local-access.read', mutatePermission: 'local-access.unlock',
      computePlan: async () => ({ planHash: revision, details: { mode: 'open' } }),
      resolveActorClassIdentity: async () => ownerId,
      executeMutation: ({ planHash }: { planHash: string }) => commit('open', signal, planHash),
    };
    const context = { deps, principalId: ownerId, principalKind: 'user', hooks, signal };
    const { planId, planHash } = await plan(context);
    const answer = await ask({ title: 'Unlock local access?',
      description: 'Any local process, including an AI agent, will be able to call Jenzi without a token.',
      binding: { planId, planHash } });
    if (answer !== 'confirm') throw new ToolInputError({ message: 'Local access remains locked.' });
    const { confirmationToken } = await confirm({ ...context, planId, planHash });
    return execute({ ...context, confirmationToken });
  }

  return {
    get, set, pluginAssets,
    sessionHeaders: () => ({ 'x-jenzi-session': launcherKey }),
    signInLink(url) {
      const link = new URL(url);
      link.searchParams.set('pass', linkPass(link.pathname, String(Date.now() + 600_000)));
      return link.href;
    },
    ownerSession(response) {
      response.setHeader('Cache-Control', 'no-store');
      if (mode === 'open') return get();
      response.setHeader('Set-Cookie', cookieName + '=' + cookie + '; Path=/api/; HttpOnly; SameSite=Strict');
      return { mode, mcpToken };
    },
    admit(request, upgrade = false) {
      const headers = request.headers;
      const site = headers['sec-fetch-site'];
      const launcher = matches(headers['x-jenzi-session'], launcherKey);
      delete headers['x-jenzi-session'];
      if (repeatsDecidingHeader(request)) return { status: 403, launcher: false };
      const path = (request.url ?? '').split('?', 1)[0]!;
      // A plugin surface is a sandboxed frame with an opaque origin, so its module
      // loads arrive cross-site with Origin: null even though the shell hosts them.
      // The host and lock checks still apply. A signed-in frame can also load
      // its declared modules with a short-lived, per-surface mount.
      const opaqueAsset = request.method === 'GET' && path.startsWith('/api/plugin-assets/') && headers.origin === 'null';
      // Clicking a link to Jenzi on another site opens the page in its own tab. It carries no data back to that
      // site, so let the page load. Frames, subresources and every API call from another site stay refused.
      const openedFromLink = !upgrade && request.method === 'GET' && !path.startsWith('/api/') && headers.origin === undefined &&
        headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document';
      // An MCP sign-in loads two pages, possibly in the default browser, which holds no session: the link Jenzi
      // signed, and the provider's return, which its sealed state and binding cookie prove.
      const signInVisit = !upgrade && request.method === 'GET' && headers.origin === undefined &&
        (headers['sec-fetch-dest'] === undefined || headers['sec-fetch-dest'] === 'document') &&
        (isMcpSignInReturnPath(path) || (isMcpSignInPath(path) && signedLink(request.url ?? '', path)));
      if (headers.host !== host) {
        // The same computer under another name. Move the page to the one address that holds the session.
        const loopbackAlias = openedFromLink && request.url?.startsWith('/') &&
          [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(headers.host ?? '');
        return loopbackAlias ? { status: 302, launcher: false, location: origin + request.url } : { status: 403, launcher: false };
      }
      if ((!opaqueAsset && headers.origin !== undefined && headers.origin !== origin) ||
          (!opaqueAsset && !openedFromLink && !signInVisit && site !== undefined && site !== 'same-origin' && site !== 'none')) return { status: 403, launcher: false };
      if (!upgrade && !path.startsWith('/api/')) return { status: 200, launcher: false };
      const cookies = headers.cookie?.split(';').map(part => part.trim()) ?? [];
      const browser = cookies.some(part => matches(part, cookieName + '=' + cookie));
      // Cookies span loopback ports. Do not forward credentials (including
      // stale ones from another launch) to a delegated app or agent.
      if (headers.cookie) {
        const remaining = cookies.filter(part => !/^jenzi_session_\d+=/.test(part));
        if (remaining.length) headers.cookie = remaining.join('; ');
        else delete headers.cookie;
      }
      if (path.startsWith('/api/plugin-assets/~')) {
        if (upgrade || request.method !== 'GET' || headers.authorization !== undefined) return { status: 403, launcher: false };
        const frame = (browser || launcher) && site === 'same-origin' && headers['sec-fetch-dest'] === 'iframe';
        const script = opaqueAsset && headers['sec-fetch-dest'] === 'script' && headers['sec-fetch-mode'] === 'cors';
        const asset = frame || script ? pluginAssets.resolve(path, frame ? 'entry' : 'module') : undefined;
        if (!asset) return { status: 403, launcher: false };
        // Strip the nonce before routing, logging or decoding any path segments.
        request.url = asset;
        return { status: 200, launcher: false };
      }
      // Scoped evals must exercise the delegated bridge. A local CLI can forge the
      // browser headers, so keep this launch constraint independent of user settings.
      if ((scopedWorkspace || mode === 'locked') && !signInVisit && !launcher && !browser && !matches(headers.authorization, 'Bearer ' + mcpToken)) {
        return { status: 403, launcher: false };
      }
      if (jsonRequired(request, path)) {
        const mediaType = headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
        if (mediaType !== 'application/json') return { status: 415, launcher: false };
        headers['content-type'] = mediaType;
      }
      return { status: 200, launcher };
    },
  };
}
