import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPhoneBundles, phoneStartCause, runPhonePreview } from '../src/server/expo-phone-lan.ts';

// A stand-in for `expo start --lan`: Metro on every interface, answering any path and logging what it got.
// The phone preview must start it the normal Expo way and put nothing in front of it.
const fakeExpoCli = String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
writeFileSync('started.json', JSON.stringify({ argv: process.argv.slice(2), env: {
  REACT_NATIVE_PACKAGER_HOSTNAME: process.env.REACT_NATIVE_PACKAGER_HOSTNAME,
  EXPO_PACKAGER_PROXY_URL: process.env.EXPO_PACKAGER_PROXY_URL,
  EXPO_PUBLIC_BOARD_API: process.env.EXPO_PUBLIC_BOARD_API,
  EXPO_OFFLINE: process.env.EXPO_OFFLINE, HOME: process.env.HOME, EXPO_TOKEN: process.env.EXPO_TOKEN,
  CI: process.env.CI, EXPO_HOME_OVERRIDE: process.env.__UNSAFE_EXPO_HOME_DIRECTORY,
} }));
// Like Metro: the manifest at / names the platform's bundle, and a bundle that fails to compile answers 500.
const failing = existsSync('bundle-fails.txt') ? readFileSync('bundle-fails.txt', 'utf8').trim() : '';
createServer((req, res) => {
  appendFileSync('requests.log', req.url + '\n');
  if (req.url === '/status') return res.end('packager-status:running');
  const platform = req.headers['expo-platform'];
  if (req.url === '/' && platform) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ launchAsset: { url: 'http://' + process.env.REACT_NATIVE_PACKAGER_HOSTNAME + ':' + port
      + '/index.bundle?platform=' + platform + '&dev=true&hot=false&lazy=true&transform.engine=hermes' } }));
  }
  const bundle = /^\/index\.bundle\?platform=(\w+)&/.exec(req.url ?? '')?.[1];
  if (bundle && bundle === failing) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ type: 'UnableToResolveError', message: 'Unable to resolve module ./Missing from src/App.tsx' }));
  }
  res.end(bundle ? '__d(function bundle(){});' : 'metro');
}).listen(port, '0.0.0.0', () => {
  console.log(existsSync('alternate-banner') ? 'Metro started on port ' + port : 'Waiting on http://localhost:' + port);
  // What Expo Go forwards from the phone: a red-box error and a console line that carries a secret.
  console.error('ERROR  [TypeError: Cannot read property \'play\' of undefined] (android) at PlayButton');
  console.log('LOG  (android) sign-in used token ghp_' + 'a'.repeat(36));
});
`;

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { await Promise.all(cleanups.splice(0).map((cleanup) => cleanup())); });

async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const listenTcp = (server: Server, port: number, host: string) => new Promise<void>((resolve, reject) => {
  server.once('error', reject).listen(port, host, () => resolve());
});

type Board = (req: IncomingMessage, res: ServerResponse, origin: string) => Promise<void>;

/** Starts the phone preview against the fake Expo CLI, without waiting for its QR. */
async function launchPhone(board?: Board, { failingBundle, alternateBanner, hostLogin = () => undefined, verifyLogin = async () => 'signed-in' }: {
  alternateBanner?: boolean;
  failingBundle?: 'android' | 'ios'; hostLogin?: () => { home: string } | undefined;
  verifyLogin?: () => Promise<'signed-in' | 'expired'>;
} = {}) {
  const cwd = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-phone-lan-'));
  const cli = join(cwd, 'fake-expo-cli.mjs');
  await writeFile(cli, fakeExpoCli);
  if (alternateBanner) await writeFile(join(cwd, 'alternate-banner'), '');
  if (failingBundle) await writeFile(join(cwd, 'bundle-fails.txt'), failingBundle);
  const controller = new AbortController();
  const roles: string[] = [];
  const logged: string[] = [];
  const notices: (string | undefined)[] = [];
  let sent!: (url: string) => void;
  const qr = new Promise<string>((resolve) => { sent = resolve; });
  const run = runPhonePreview({
    signal: controller.signal, listenTcp, hostLogin, onLog: (text: string) => logged.push(text), verifyLogin, send: (url: string, notice?: string) => { notices.push(notice); sent(url); },
    portPlan: { async bind(role, { start, stop }) {
      roles.push(role);
      const port = await freePort();
      const value = await start(port);
      return { port, value, async stop() { await stop(value); } };
    } },
    stage: async () => ({ cwd, cli, board }),
  });
  const stop = async () => { controller.abort(); await run.catch(() => undefined); };
  cleanups.push(async () => { await stop(); await rm(cwd, { recursive: true, force: true }); });
  return { cwd, roles, run, qr, stop, notices, logged };
}

async function startPhone(board?: Board, options?: Parameters<typeof launchPhone>[1]) {
  const { cwd, roles, run, qr, stop, notices, logged } = await launchPhone(board, options);
  const url = await Promise.race([qr, run.then(() => { throw new Error('The phone preview stopped before it was ready'); })]);
  const started = JSON.parse(await readFile(join(cwd, 'started.json'), 'utf8')) as { argv: string[]; env: Record<string, string | undefined> };
  const requests = async () => (await readFile(join(cwd, 'requests.log'), 'utf8')).split('\n').filter(Boolean);
  return { url, started, roles, requests, stop, notices, logged };
}

describe('phone preview on the LAN', () => {
  it.each([{}, { url: 'invalid fixture' }])('records a safe cause for an unusable launch asset %j', async launchAsset => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ launchAsset }));
    try {
      const check = checkPhoneBundles({ metroOrigin: 'http://localhost', signal: new AbortController().signal });
      await expect(check.catch(phoneStartCause)).resolves.toBe('Metro did not return a valid Android manifest.');
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      request.mockRestore();
    }
  });

  it('checks a running Metro and both bundles even when the CLI changes its startup banner', async () => {
    const phone = await launchPhone(undefined, { alternateBanner: true });
    await vi.waitFor(() => expect(phone.logged.join('')).toContain('Metro started on port'), { timeout: 5000 });
    await vi.waitFor(async () => {
      const requests = await readFile(join(phone.cwd, 'requests.log'), 'utf8').catch(() => '');
      expect(requests.split('\n')).toContain('/status');
    }, { timeout: 5000 });
    const url = await Promise.race([phone.qr, phone.run]);
    expect(url).toMatch(/^exp:\/\//);
    const requests = await readFile(join(phone.cwd, 'requests.log'), 'utf8');
    for (const os of ['android', 'ios']) expect(requests).toContain('/index.bundle?platform=' + os + '&');
  }, 20_000);

  // 12-15: dead buttons on Android left no trace, because Metro's output (where Expo Go forwards the phone's
  // console and red-box errors) was read only when startup failed.
  it('hands every Metro output chunk, including the phone\'s forwarded errors, to onLog', async () => {
    const { logged } = await startPhone();
    await vi.waitFor(() => expect(logged.join('')).toContain("Cannot read property 'play' of undefined] (android)"));
  }, 30_000);

  // iPhone Expo Go only opens a manifest signed by the same Expo account as the phone. Only the real
  // Expo CLI, online and seeing the owner's login, signs it. Android does not care either way.
  it('starts Expo online with the owner\'s own Expo home when the Mac is signed in to Expo', async () => {
    const { started } = await startPhone(undefined, { hostLogin: () => ({ home: '/Users/owner' }) });
    expect(started.env.EXPO_OFFLINE, 'Offline Expo cannot sign the manifest').toBeUndefined();
    expect(started.env.EXPO_HOME_OVERRIDE, 'An isolated Expo home hides the login').toBeUndefined();
    expect(started.env.HOME).toBe('/Users/owner');
    expect(started.env.CI, 'CI disables Metro watching and Fast Refresh').toBeUndefined();
  }, 30_000);

  it('starts offline and isolated, and tells the owner, when the saved Expo sign-in has expired', async () => {
    const { started, notices, url } = await startPhone(undefined, { hostLogin: () => ({ home: '/Users/owner' }), verifyLogin: async () => 'expired' });
    expect(url, 'Android still gets its QR code').toMatch(/^exp:\/\//);
    expect(started.env.EXPO_OFFLINE).toBe('1');
    expect(started.env.EXPO_HOME_OVERRIDE).toMatch(/\.expo-home$/);
    expect(started.env.HOME).toBeUndefined();
    expect(notices).toEqual(['Your Expo sign-in on this Mac has expired. Run npx expo login, then reopen the phone preview.']);
  }, 30_000);

  it('says nothing extra when the saved Expo sign-in is valid', async () => {
    const { notices } = await startPhone(undefined, { hostLogin: () => ({ home: '/Users/owner' }), verifyLogin: async () => 'signed-in' });
    expect(notices).toEqual([undefined]);
  }, 30_000);

  it('keeps the offline, isolated start when the Mac is not signed in to Expo', async () => {
    const { started } = await startPhone();
    expect(started.env.EXPO_OFFLINE).toBe('1');
    expect(started.env.EXPO_HOME_OVERRIDE).toMatch(/\.expo-home$/);
    expect(started.env.HOME).toBeUndefined();
  }, 30_000);

  it('starts Metro with expo start --lan and puts the plain exp://host:port URL in the QR code', async () => {
    const { url, started, roles } = await startPhone();
    const port = started.argv[started.argv.indexOf('--port') + 1];
    expect(url).toMatch(/^exp:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
    expect(url).toBe('exp://' + started.env.REACT_NATIVE_PACKAGER_HOSTNAME + ':' + port);
    expect(started.argv).toContain('--lan');
    expect(started.argv).not.toContain('--localhost');
    expect(started.env.EXPO_PACKAGER_PROXY_URL, 'No proxy sits in front of Metro').toBeUndefined();
    expect(started.env.EXPO_PUBLIC_BOARD_API, 'A standalone Expo app has no Board').toBeUndefined();
    expect(roles).toEqual(['Metro']);
  }, 30_000);

  // The paths Expo Go 58.0.5 on Android asked for, from the owner's phone. React Native dev support
  // builds these from the bare host:port, so they must reach Metro exactly as sent.
  it('lets every Expo Go request path reach Metro unmodified', async () => {
    const { url, requests } = await startPhone();
    const origin = url.replace(/^exp:/, 'http:');
    const paths = ['/status', '/index.bundle?platform=android&dev=true&hot=false&lazy=true&transform.engine=hermes',
      '/hot', '/message', '/message?device=a1b2c3&app=host.exp.exponent&clientid=x',
      '/inspector/device?name=Pixel%208&app=host.exp.exponent&device=a1b2c3', '/inspector/network'];
    const before = (await requests()).length;
    for (const path of paths) expect((await fetch(origin + path)).status, path).toBe(200);
    expect((await requests()).slice(before)).toEqual(paths);
  }, 30_000);

  // Spec (web-mobile-both): the QR appears only after the real Expo Go bundle compiles for Android and for iOS.
  it('fetches the Android and iOS bundles named by Expo Go manifests before it sends the QR', async () => {
    const { requests } = await startPhone();
    const seen = await requests();
    for (const platform of ['android', 'ios']) {
      expect(seen.some((path) => path.startsWith('/index.bundle?platform=' + platform + '&')), platform).toBe(true);
    }
    expect(seen.filter((path) => path === '/').length, 'One Expo Go manifest per platform').toBe(2);
  }, 30_000);

  it('shows no QR and names the platform when a bundle does not compile', async () => {
    let sent = false;
    const phone = await launchPhone(undefined, { failingBundle: 'ios' });
    void phone.qr.then(() => { sent = true; });
    await expect(phone.run).rejects.toThrow(/iPhone bundle did not compile.*Unable to resolve module \.\/Missing/);
    expect(sent).toBe(false);
  }, 30_000);

  it('withholds the QR and stops at the first platform when the Android bundle does not compile', async () => {
    const phone = await launchPhone(undefined, { failingBundle: 'android' });
    const outcome = await Promise.race([
      phone.qr.then(() => 'qr-sent' as const),
      phone.run.then(() => 'stopped' as const, (error: unknown) => error),
    ]);
    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toMatch(/Android bundle did not compile.*Unable to resolve module \.\/Missing/);
    const requests = (await readFile(join(phone.cwd, 'requests.log'), 'utf8')).split('\n').filter(Boolean);
    expect(requests.some((path) => path.startsWith('/index.bundle?platform=ios&')),
      'The iPhone bundle is not checked after the Android one fails').toBe(false);
  }, 30_000);

  it('serves a linked app’s Board at a plain /board route on the LAN, and stops it with Metro', async () => {
    const seen: string[] = [];
    const board: Board = async (req, res, origin) => {
      seen.push(origin);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ tasks: [{ id: '1', title: 'From the phone', done: false }] }));
    };
    const { url, started, roles, stop } = await startPhone(board);
    const api = started.env.EXPO_PUBLIC_BOARD_API!;
    expect(api).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
    expect(new URL(api).hostname).toBe(new URL(url.replace(/^exp:/, 'http:')).hostname);
    expect(roles).toEqual(['Metro', 'phone board']);
    const response = await fetch(api + '/board');
    expect(response.status).toBe(200);
    expect((await response.json()).tasks[0].title).toBe('From the phone');
    expect(seen).toEqual([api]);
    expect((await fetch(api + '/status')).status, 'The Board server only serves /board').toBe(404);
    await stop();
    await expect(fetch(api + '/board', { signal: AbortSignal.timeout(2_000) })).rejects.toThrow();
    await expect(fetch(url.replace(/^exp:/, 'http:') + '/status', { signal: AbortSignal.timeout(2_000) })).rejects.toThrow();
  }, 30_000);
});

describe('missing core/ in a phone bundle error', () => {
  it('tells the assistant a missing core/ was never created', async () => {
    const { missingCoreHint } = await import('../src/server/expo-phone-lan.ts');
    const hint = missingCoreHint('Unable to resolve module ../../core/hooks from /w/mobile/src/App.tsx: ../../core/hooks could not be found');
    expect(hint).toMatch(/never created/);
    expect(hint).toMatch(/do not try to restore/);
    expect(hint).toMatch(/real React Native screens/);
    expect(missingCoreHint('Unable to resolve module ../../core from /w/mobile/src/App.tsx')).toMatch(/never created/);
  });

  it('also recognises the quoted form Expo prints', async () => {
    const { missingCoreHint } = await import('../src/server/expo-phone-lan.ts');
    expect(missingCoreHint('Unable to resolve "../../core/hooks" from "mobile/src/App.tsx"')).toMatch(/never created/);
    expect(missingCoreHint("Unable to resolve '../../core' from 'mobile/src/App.tsx'")).toMatch(/never created/);
    expect(missingCoreHint('Unable to resolve "lodash" from "mobile/src/App.tsx"')).toBe('');
    expect(missingCoreHint('Unable to resolve "./core.tsx" from "mobile/src/App.tsx"')).toBe('');
  });

  it('leaves other Metro errors alone', async () => {
    const { missingCoreHint } = await import('../src/server/expo-phone-lan.ts');
    expect(missingCoreHint('Unable to resolve module lodash from /w/mobile/src/App.tsx')).toBe('');
    expect(missingCoreHint('SyntaxError: Unexpected token in /w/mobile/src/core.tsx')).toBe('');
  });
});
