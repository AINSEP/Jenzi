/**
 * Tests for `apps/server/src/security.ts`.
 *
 * Placed in `tests/` rather than `src/**\/__tests__/` because that is the only location the repo's
 * runner actually collects: `vitest.config.ts` includes `apps/**\/__tests__/**\/*.test.ts` and
 * nothing under `src/`.
 *
 * The gate is asserted against a real `http.Server` rather than a mocked one. The whole reason
 * `installStrictApiAuth` exists is that it wraps Node's `'request'` listener — a fake server would
 * assert the mock's contract instead of Node's, which is exactly the thing that could be wrong.
 */
import { createServer, type Server } from 'node:http';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyOriginAllowList,
  authorizeApiRequest,
  hardenDaemonBoot,
  hardenedDaemonSurface,
  installStrictApiAuth,
  pathFromRequestUrl,
  provisionApiToken,
  resolveTokenFile,
  VIBECODING_DEV_ORIGINS,
} from '../src/security.ts';

const TOKEN = 'test-token-0123456789';

function freshDataDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'jenzi-security-'));
}

/** A token path in its own temp dir, never inside the dataDir under test. */
function freshTokenFile(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), 'jenzi-token-')), 'api-token');
}

const openServers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

/** Boots a gated server whose downstream handler answers `200 downstream`, and returns its origin. */
async function gatedServer(options: { token?: string } = {}): Promise<string> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('downstream');
  });
  installStrictApiAuth({ server, token: options.token ?? TOKEN });
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server did not bind a port');
  return `http://127.0.0.1:${address.port}`;
}

describe('pathFromRequestUrl', () => {
  it.each([
    [undefined, '/'],
    ['/', '/'],
    ['/api/agents', '/api/agents'],
    ['/api/tools/search?q=a', '/api/tools/search'],
    ['/api/agents#frag', '/api/agents'],
    ['/api/health/', '/api/health'],
    ['//api/agents', '//api/agents'],
    ['api/agents', '/api/agents'],
    ['http://example.test/api/runs?x=1', '/api/runs'],
    ['https://example.test/api/runs', '/api/runs'],
  ])('maps %s to %s', (url, expected) => {
    expect(pathFromRequestUrl({ url })).toBe(expected);
  });

  it('falls back to / on an unparseable absolute-form target', () => {
    expect(pathFromRequestUrl({ url: 'http://[unclosed/api/agents' })).toBe('/');
  });

  it('leaves percent-escapes undecoded so an encoded probe path misses the exemption', () => {
    // Fail-closed direction: `/api/%68ealth` must NOT compare equal to `/api/health`.
    expect(pathFromRequestUrl({ url: '/api/%68ealth' })).toBe('/api/%68ealth');
  });
});

describe('authorizeApiRequest', () => {
  const auth = (path: string, authorization?: string) =>
    authorizeApiRequest({ path, authorization, token: TOKEN });

  it('allows the open probe paths with no credential', () => {
    expect(auth('/api/health')).toBe('allow');
    expect(auth('/api/ready')).toBe('allow');
    expect(auth('/api/version')).toBe('allow');
  });

  it('denies /api with no credential, by prefix — not by a fixed exempt list', () => {
    // `sandbox-routes.ts`'s `/api/sandbox/*` is mounted after this module ships; a route this test
    // has never heard of must still be gated, which only a prefix test (not an enumerated list)
    // guarantees.
    expect(auth('/api/agents')).toBe('unauthorized');
    expect(auth('/api/sandbox/exec')).toBe('unauthorized');
  });

  it('matches exempt paths by exact equality, never by prefix', () => {
    expect(auth('/api/healthz')).toBe('unauthorized');
    expect(auth('/api/health/agents')).toBe('unauthorized');
  });

  it('allows anything outside /api with no credential — the project site, not daemon surface', () => {
    // `sandbox-routes.ts`'s `/` catch-all proxies exactly this traffic to the sandbox's own
    // (already-unauthenticated) preview server; see `isApiPath`'s doc for why this is not a new
    // exposure. Regression guard for the OLD default-deny-everything behavior this gate had before
    // that catch-all existed.
    expect(auth('/')).toBe('allow');
    expect(auth('/anything')).toBe('allow');
    expect(auth('/assets/index-abc123.js')).toBe('allow');
    expect(auth('/@vite/client')).toBe('allow');
  });

  it('still gates /api spellings a real request could route to the real handler with', () => {
    // These must stay `unauthorized` even though none of them is the literal string `/api/...` —
    // Express decodes and normalizes before routing, so treating any of these as "not /api" here
    // would let them skip the token on the way to a real `/api/*` handler. See `isApiPath`'s doc.
    expect(auth('//api/agents')).toBe('unauthorized');
    expect(auth('/API/agents')).toBe('unauthorized');
    expect(auth('/%61pi/agents')).toBe('unauthorized'); // %61 decodes to 'a'
    expect(auth('/api/%2e%2e/agents')).toBe('unauthorized');
    expect(auth('/%zz')).toBe('unauthorized'); // malformed escape — fails closed
  });

  it('rejects a missing, malformed, or wrong credential', () => {
    expect(auth('/api/agents', undefined)).toBe('unauthorized');
    expect(auth('/api/agents', TOKEN)).toBe('unauthorized'); // no `Bearer ` scheme
    expect(auth('/api/agents', 'Basic ' + TOKEN)).toBe('unauthorized');
    expect(auth('/api/agents', 'Bearer ')).toBe('unauthorized');
    expect(auth('/api/agents', 'Bearer wrong')).toBe('unauthorized');
    // A correct prefix must not pass: the compare is whole-value, not longest-match.
    expect(auth('/api/agents', `Bearer ${TOKEN.slice(0, -1)}`)).toBe('unauthorized');
    expect(auth('/api/agents', `Bearer ${TOKEN}extra`)).toBe('unauthorized');
  });

  it('accepts an exact token, with a case-insensitive scheme per RFC 7235 §2.1', () => {
    expect(auth('/api/agents', `Bearer ${TOKEN}`)).toBe('allow');
    expect(auth('/api/agents', `bearer ${TOKEN}`)).toBe('allow');
  });

  it('honours a caller-supplied exemption set', () => {
    const decision = authorizeApiRequest(
      { path: '/api/custom', authorization: undefined, token: TOKEN },
      { exemptPaths: ['/api/custom'] },
    );
    expect(decision).toBe('allow');
    // Supplying a set replaces the default rather than extending it.
    expect(
      authorizeApiRequest(
        { path: '/api/health', authorization: undefined, token: TOKEN },
        { exemptPaths: ['/api/custom'] },
      ),
    ).toBe('unauthorized');
  });
});

describe('resolveTokenFile', () => {
  it('defaults to ~/.jenzi/api-token — outside dataDir by construction', () => {
    const file = resolveTokenFile({ dataDir: '/tmp/jenzi-data' }, { env: {}, home: '/home/dev' });
    expect(file).toBe(path.join('/home/dev', '.jenzi', 'api-token'));
  });

  it('honours JENZI_API_TOKEN_FILE', () => {
    const file = resolveTokenFile(
      { dataDir: '/tmp/jenzi-data' },
      { env: { JENZI_API_TOKEN_FILE: '/etc/jenzi/tok' }, home: '/home/dev' },
    );
    expect(file).toBe('/etc/jenzi/tok');
  });

  it('refuses any path inside dataDir — agent runs execute at <dataDir>/workspace', () => {
    // The whole point of the guard: `<dataDir>/api-token` is `../api-token` from the cwd of an
    // agent CLI running with permissions bypassed.
    for (const candidate of [
      '/tmp/jenzi-data/api-token',
      '/tmp/jenzi-data/workspace/api-token',
      '/tmp/jenzi-data',
      '/tmp/jenzi-data/nested/deep/tok',
    ]) {
      expect(() =>
        resolveTokenFile({ dataDir: '/tmp/jenzi-data' }, { env: { JENZI_API_TOKEN_FILE: candidate } }),
      ).toThrow(/must not live inside dataDir/);
    }
  });

  it('is not fooled by a traversal that lands back inside dataDir', () => {
    expect(() =>
      resolveTokenFile(
        { dataDir: '/tmp/jenzi-data' },
        { env: { JENZI_API_TOKEN_FILE: '/tmp/jenzi-data/workspace/../api-token' } },
      ),
    ).toThrow(/must not live inside dataDir/);
  });

  it('allows a sibling directory whose name merely shares a prefix', () => {
    expect(
      resolveTokenFile(
        { dataDir: '/tmp/jenzi-data' },
        { env: { JENZI_API_TOKEN_FILE: '/tmp/jenzi-data-secrets/api-token' } },
      ),
    ).toBe('/tmp/jenzi-data-secrets/api-token');
  });
});

describe('provisionApiToken', () => {
  it('honours an operator-supplied JINI_API_TOKEN and never writes it to disk', () => {
    const tokenFile = freshTokenFile();
    const env: NodeJS.ProcessEnv = { JINI_API_TOKEN: '  operator-secret  ' };
    const result = provisionApiToken({ tokenFile }, { env });

    expect(result).toEqual({ token: 'operator-secret', source: 'env', tokenFile: null });
    expect(env.JINI_API_TOKEN).toBe('operator-secret');
    expect(() => statSync(tokenFile)).toThrow();
  });

  it('treats a whitespace-only env token as unset', () => {
    const env: NodeJS.ProcessEnv = { JINI_API_TOKEN: '   ' };
    expect(provisionApiToken({ tokenFile: freshTokenFile() }, { env }).source).toBe('minted');
  });

  it('mints a 256-bit token, writes it 0600 in a 0700 directory, and exports it', () => {
    const tokenFile = freshTokenFile();
    const env: NodeJS.ProcessEnv = {};
    const result = provisionApiToken({ tokenFile }, { env });

    expect(result.source).toBe('minted');
    expect(result.tokenFile).toBe(tokenFile);
    // 32 CSPRNG bytes, base64url — 43 characters, no padding.
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(env.JINI_API_TOKEN).toBe(result.token);
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(result.token);
  });

  it('creates a missing token directory rather than failing the first boot', () => {
    const tokenFile = path.join(mkdtempSync(path.join(tmpdir(), 'jenzi-home-')), '.jenzi', 'api-token');
    const result = provisionApiToken({ tokenFile }, { env: {} });

    expect(result.source).toBe('minted');
    expect(statSync(path.dirname(tokenFile)).mode & 0o777).toBe(0o700);
  });

  it('reuses the same token on a later boot rather than rotating it', () => {
    const tokenFile = freshTokenFile();
    const first = provisionApiToken({ tokenFile }, { env: {} });
    const env: NodeJS.ProcessEnv = {};
    const second = provisionApiToken({ tokenFile }, { env });

    expect(second.token).toBe(first.token);
    expect(second.source).toBe('file');
    expect(env.JINI_API_TOKEN).toBe(first.token);
  });

  it('tightens a token file left group- or world-readable', () => {
    const tokenFile = freshTokenFile();
    writeFileSync(tokenFile, 'pre-existing-token\n', 'utf8');
    chmodSync(tokenFile, 0o644);

    const result = provisionApiToken({ tokenFile }, { env: {} });

    expect(result).toEqual({ token: 'pre-existing-token', source: 'file', tokenFile });
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
  });

  it('recovers from an empty token file rather than failing every later boot', () => {
    // An interrupted first boot can leave the file created but unwritten. `wx` then fails EEXIST
    // forever unless that case is distinguished from losing a race to a real token.
    const tokenFile = freshTokenFile();
    writeFileSync(tokenFile, '\n  \n', { encoding: 'utf8', mode: 0o644 });

    const result = provisionApiToken({ tokenFile }, { env: {} });

    expect(result.source).toBe('minted');
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(result.token);
    // The overwrite path must tighten permissions too: `writeFileSync`'s `mode` applies only on
    // creation, so a pre-existing 0644 file would otherwise stay 0644.
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
  });
});

describe('hardenDaemonBoot', () => {
  it('never provisions a token inside dataDir', () => {
    const dataDir = freshDataDir();
    const home = mkdtempSync(path.join(tmpdir(), 'jenzi-home-'));
    const env: NodeJS.ProcessEnv = {};

    const result = hardenDaemonBoot({ dataDir }, { env, home });

    expect(result.token.tokenFile).not.toBeNull();
    expect(result.token.tokenFile!.startsWith(dataDir)).toBe(false);
    expect(result.config).toBe(hardenedDaemonSurface);
    expect(env.JINI_API_TOKEN).toBe(result.token.token);
    expect(env.JINI_ALLOWED_ORIGINS).toBe(VIBECODING_DEV_ORIGINS.join(','));
    expect(result.token.tokenFile).toBe(path.join(home, '.jenzi', 'api-token'));
  });

  it('refuses to boot when an operator points the token file into dataDir', () => {
    const dataDir = freshDataDir();
    expect(() =>
      hardenDaemonBoot(
        { dataDir },
        { env: { JENZI_API_TOKEN_FILE: path.join(dataDir, 'workspace', 'api-token') } },
      ),
    ).toThrow(/must not live inside dataDir/);
  });
});

describe('applyOriginAllowList', () => {
  it('sets the Vibecoding dev origins when nothing is configured', () => {
    const env: NodeJS.ProcessEnv = {};
    const result = applyOriginAllowList({ env });

    expect(result).toBe('http://localhost:5273,http://127.0.0.1:5273');
    expect(env.JINI_ALLOWED_ORIGINS).toBe(result);
  });

  it('never widens or overwrites an operator-supplied list', () => {
    const env: NodeJS.ProcessEnv = { JINI_ALLOWED_ORIGINS: 'http://localhost:9999' };
    expect(applyOriginAllowList({ env })).toBe('http://localhost:9999');
    expect(env.JINI_ALLOWED_ORIGINS).toBe('http://localhost:9999');
  });

  it('treats a whitespace-only list as unset', () => {
    const env: NodeJS.ProcessEnv = { JINI_ALLOWED_ORIGINS: '  ' };
    expect(applyOriginAllowList({ env })).toBe(VIBECODING_DEV_ORIGINS.join(','));
  });

  it('accepts a caller-supplied origin list', () => {
    const env: NodeJS.ProcessEnv = {};
    expect(applyOriginAllowList({ env }, { origins: ['http://localhost:1234'] })).toBe(
      'http://localhost:1234',
    );
  });

  it('lists only exact http loopback origins — never a bare port, never https, never a LAN host', () => {
    // Regression guard for the F6 decision: `JINI_WEB_PORT` was rejected because it admits
    // https:// and any private-LAN host on the same port. Every entry here must be a full origin.
    for (const origin of VIBECODING_DEV_ORIGINS) {
      expect(origin).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
    }
  });
});

describe('hardenedDaemonSurface', () => {
  it('denies egress and db:admin by capability, and the terminal by feature', () => {
    // A regression guard, not a restatement: moving `terminal` into `capabilities` as
    // `'host:exec': false` would also unmount `hostTools` (`builtin-features.ts:405` declares
    // both), and moving egress the other way would lose the boot error on re-enable
    // (`feature-activation.ts:149-155`).
    expect(hardenedDaemonSurface.capabilities).toEqual({ 'net:egress': false, 'db:admin': false });
    expect(hardenedDaemonSurface.features).toEqual({ terminal: false });
    expect(Object.isFrozen(hardenedDaemonSurface.capabilities)).toBe(true);
    expect(Object.isFrozen(hardenedDaemonSurface.features)).toBe(true);
  });

  it('never denies host:exec, which hostTools also needs', () => {
    expect('host:exec' in hardenedDaemonSurface.capabilities).toBe(false);
  });
});

describe('installStrictApiAuth', () => {
  it('refuses to install with an empty token', () => {
    const server = createServer(() => {});
    openServers.push(server);
    expect(() => installStrictApiAuth({ server, token: '' })).toThrow(/empty token/);
  });

  it('refuses to install when it cannot identify exactly one downstream listener', () => {
    const bare = createServer();
    openServers.push(bare);
    expect(() => installStrictApiAuth({ server: bare, token: TOKEN })).toThrow(/found 0/);

    const doubled = createServer(() => {});
    doubled.on('request', () => {});
    openServers.push(doubled);
    expect(() => installStrictApiAuth({ server: doubled, token: TOKEN })).toThrow(/found 2/);
  });

  it('401s an unauthenticated request without reaching the downstream handler', async () => {
    const origin = await gatedServer();
    const response = await fetch(`${origin}/api/agents`);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: 'API_TOKEN_REQUIRED', message: 'Authorization: Bearer <JINI_API_TOKEN> required' },
    });
  });

  it('401s a wrong token and a forged proxy header alike', async () => {
    const origin = await gatedServer();
    const wrong = await fetch(`${origin}/api/agents`, { headers: { authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);

    // `@jini-ai/http-kit`'s own gate keys its loopback exemption off forwarding headers; this one
    // has no exemption to withhold, so the header changes nothing in either direction.
    const forged = await fetch(`${origin}/api/agents`, { headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(forged.status).toBe(401);
  });

  it('passes a correctly authenticated request through to the downstream handler', async () => {
    const origin = await gatedServer();
    const response = await fetch(`${origin}/api/agents`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('downstream');
  });

  it('leaves the probe paths open, with or without a trailing slash', async () => {
    const origin = await gatedServer();
    expect((await fetch(`${origin}/api/health`)).status).toBe(200);
    expect((await fetch(`${origin}/api/health/`)).status).toBe(200);
    expect((await fetch(`${origin}/api/ready`)).status).toBe(200);
    expect((await fetch(`${origin}/api/version`)).status).toBe(200);
  });

  it('gates a POST before its body is consumed', async () => {
    const origin = await gatedServer();
    const response = await fetch(`${origin}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contextRef: '{}', agentId: 'claude' }),
    });
    expect(response.status).toBe(401);
  });

  it('passes a project-site request through with no credential at all', async () => {
    // The load-bearing case for `sandbox-routes.ts`'s `/` catch-all: an Electron `<webview>` cannot
    // attach an `Authorization` header to its own navigation request, so this path must reach the
    // downstream handler (here, the proxy to the sandbox's dev server) with none.
    const origin = await gatedServer();
    const response = await fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('downstream');
  });
});
