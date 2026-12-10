import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runPhonePreview } from '../src/server/expo-phone-lan.ts';

// A stand-in for `expo start` that answers the way Expo CLI 58 does: with a Forwarded host it emits
// manifest URLs relative to the server root, and without one it uses only the proxy URL's host and
// port. Either way the URLs lack the gateway's secret prefix, which is the bug this file guards.
const fakeExpoCli = String.raw`
import { createServer } from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const proxy = new URL(process.env.EXPO_PACKAGER_PROXY_URL);
createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/status') return res.end('packager-status:running');
  if (url.pathname === '/index.bundle') return res.writeHead(200, { 'content-type': 'application/javascript' }).end('globalThis.fixtureBundle = true;');
  if (url.pathname === '/assets/assets/icon.png') return res.writeHead(200, { 'content-type': 'image/png' }).end('png');
  const platform = req.headers['expo-platform'];
  if (url.pathname !== '/' || !platform) return res.writeHead(404).end();
  const root = /host=/.test(req.headers.forwarded ?? '') ? '' : proxy.origin + '/';
  const json = JSON.stringify({
    launchAsset: { key: 'bundle', contentType: 'application/javascript', url: root + 'index.bundle?platform=' + platform + '&dev=true' },
    assets: [],
    extra: { expoClient: { name: 'Fixture', sdkVersion: '58.0.0', hostUri: proxy.host, iconUrl: root + 'assets/assets/icon.png',
      updates: { url: 'https://u.expo.dev/fixture' } }, expoGo: { debuggerHost: proxy.host, developer: { tool: 'expo-cli' } } },
  });
  if (/multipart\/mixed/.test(req.headers.accept ?? '')) {
    const b = 'formdata-fixture';
    // The framing Expo's multitars writes, Content-Length included.
    return res.writeHead(200, { 'content-type': 'multipart/mixed; boundary=' + b })
      .end('--' + b + '\r\nContent-Disposition: form-data; name="manifest"; filename="manifest"\r\nContent-Type: application/json\r\nContent-Length: ' +
        Buffer.byteLength(json) + '\r\n\r\n' + json + '\r\n--' + b + '--\r\n\r\n');
  }
  res.writeHead(200, { 'content-type': 'application/expo+json' }).end(json);
}).listen(port, '127.0.0.1', () => console.log('Waiting on http://localhost:' + port));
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

async function startGateway() {
  const cwd = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-phone-gateway-'));
  const cli = join(cwd, 'fake-expo-cli.mjs');
  await writeFile(cli, fakeExpoCli);
  const controller = new AbortController();
  let sent!: (url: string) => void;
  const landing = new Promise<string>((resolve) => { sent = resolve; });
  const run = runPhonePreview({
    signal: controller.signal, name: 'Fixture', sdk: '58.1.1', listenTcp, send: sent,
    portPlan: { bind: async <T,>(_role: unknown, start: (port: number) => T | Promise<T>) => {
      const port = await freePort();
      return { port, value: await start(port) as T, release() {} };
    } },
    stage: async () => ({ cwd, cli }),
  });
  cleanups.push(async () => { controller.abort(); await run.catch(() => undefined); await rm(cwd, { recursive: true, force: true }); });
  return Promise.race([landing, run.then(() => { throw new Error('The phone preview stopped before it was ready'); })]);
}

function manifestFrom(body: string, type: string) {
  const boundary = /boundary=([^;]+)/.exec(type)?.[1];
  if (!boundary) return JSON.parse(body);
  const part = body.split('--' + boundary).find((chunk) => /\bname="manifest"/.test(chunk))!;
  const json = part.slice(part.indexOf('\r\n\r\n') + 4, part.lastIndexOf('\r\n'));
  const length = /\r\nContent-Length: (\d+)/i.exec(part)?.[1];
  if (length) expect(Number(length), 'The manifest part length must match its rewritten body').toBe(Buffer.byteLength(json));
  return JSON.parse(json);
}

describe('phone gateway manifest', () => {
  it.each(['application/expo+json', 'multipart/mixed'])('gives Expo Go (%s) absolute bundle and asset URLs it can fetch through the secret prefix', async (accept) => {
    const landing = await startGateway();
    expect(landing).toMatch(/^http:\/\/[\d.]+:\d+\/phone\/[a-f0-9]{48}\/$/);
    const response = await fetch(landing, { headers: { 'expo-platform': 'ios', 'expo-protocol-version': '0', accept } });
    expect(response.status).toBe(200);
    const manifest = manifestFrom(await response.text(), response.headers.get('content-type') ?? '');

    // Expo Go fetches these as given. A relative or root URL reaches the gateway without the prefix and 404s.
    const bundleUrl: string = manifest.launchAsset.url;
    expect(URL.canParse(bundleUrl), 'launchAsset.url must be absolute: ' + bundleUrl).toBe(true);
    expect(bundleUrl.startsWith(landing + 'index.bundle?platform=ios')).toBe(true);
    const bundle = await fetch(bundleUrl);
    expect(bundle.status).toBe(200);
    expect(await bundle.text()).toContain('fixtureBundle');

    const iconUrl: string = manifest.extra.expoClient.iconUrl;
    expect(iconUrl).toBe(landing + 'assets/assets/icon.png');
    expect((await fetch(iconUrl)).status).toBe(200);
    expect(manifest.extra.expoClient.updates.url, 'Other servers keep their own URLs').toBe('https://u.expo.dev/fixture');
    expect(manifest.extra.expoClient.hostUri).toBe(new URL(landing).host);
  }, 30_000);

  // Expo Go 58.0.5 on Android drops the trailing slash of the exp:// link and asks for /phone/<secret>.
  it('serves the manifest when Expo Go asks for the link without its trailing slash', async () => {
    const landing = await startGateway();
    const response = await fetch(landing.slice(0, -1), { headers: {
      'expo-platform': 'android', 'expo-protocol-version': '1', accept: 'multipart/mixed,application/expo+json,application/json' } });
    expect(response.status).toBe(200);
    const manifest = manifestFrom(await response.text(), response.headers.get('content-type') ?? '');
    expect(manifest.launchAsset.url.startsWith(landing + 'index.bundle?platform=android')).toBe(true);
    expect((await fetch(landing.slice(0, -1) + 'x')).status, 'A longer secret must stay closed').toBe(404);
  }, 30_000);

  it('keeps every path without the secret prefix closed', async () => {
    const landing = await startGateway();
    for (const path of ['/index.bundle?platform=ios', '/assets/assets/icon.png', '/?platform=ios', '/status?x', '/symbolicate']) {
      expect((await fetch(new URL(path, landing), { headers: { 'expo-platform': 'ios' } })).status, path).toBe(404);
    }
  }, 30_000);

  // Expo Go on Android asks http://<host:port>/status before it loads the bundle, and shows
  // "Packager is not running" when that fails. The gateway answers it itself; Metro is not reached.
  it('answers the packager status check that Expo Go sends without the prefix', async () => {
    const landing = await startGateway();
    const response = await fetch(new URL('/status', landing));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('packager-status:running');
  }, 30_000);
});
