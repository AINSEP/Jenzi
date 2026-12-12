import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, networkInterfaces, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { expoDependencies } from '../server/starter.ts';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';
import { startShell } from '../server/start.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const showLabel = 'Show phone preview';
const closeLabel = 'Stop phone preview';
const nativeHeaders = (platform) => ({
  'expo-platform': platform, 'expo-protocol-version': '0', accept: 'application/expo+json, application/json',
});

function assertQrPort(qr) {
  const range = process.env.JENZI_PORT_RANGE ?? '5410-5419';
  const [first, last] = range.split('-').map(Number);
  const port = Number(qr.port);
  assert.ok(port >= first && port <= last, `QR port ${port} is outside Jenzi range ${range}`);
}

async function readQr(page) {
  const canvas = page.getByRole('img', { name: 'Phone preview QR code' });
  const failure = page.getByRole('region', { name: 'Real phone preview' }).getByRole('alert');
  await Promise.race([
    canvas.waitFor({ timeout: 65_000 }),
    failure.waitFor({ timeout: 65_000 }).then(async () => assert.fail(await failure.textContent())),
  ]);
  const { width, height, data } = await canvas.evaluate((node) => ({
    width: node.width, height: node.height, data: Array.from(node.getContext('2d').getImageData(0, 0, node.width, node.height).data),
  }));
  const { default: decode } = await import('jsqr');
  const decoded = decode(Uint8ClampedArray.from(data), width, height);
  assert.ok(decoded?.data, 'The rendered pixels must decode as a QR code');
  return new URL(decoded.data);
}

/** Metro's own http URL at the QR's host and port. Expo Go builds every dev-server URL this way. */
const metro = (qr, path = '/') => new URL(path, 'http://' + qr.host);

function assertPlainExpoUrl(qr) {
  assert.equal(qr.protocol, 'exp:');
  assert.equal(qr.href, 'exp://' + qr.host, 'The QR is the plain exp://<lan-ip>:<port> that `expo start --lan` shows');
}

async function openManifest(qr, platform) {
  const manifestUrl = metro(qr);
  const response = await fetch(manifestUrl, { headers: nativeHeaders(platform) });
  assert.equal(response.status, 200, await response.clone().text());
  const manifest = await response.json();
  assert.match(manifest.extra.expoClient.sdkVersion, /^58\./);
  assert.equal(manifest.extra.expoGo.username, undefined, 'No local Expo account is used');
  assert.ok(URL.canParse(manifest.launchAsset.url), 'launchAsset.url must be absolute: ' + manifest.launchAsset.url);
  const bundleUrl = new URL(manifest.launchAsset.url);
  assert.equal(bundleUrl.origin, manifestUrl.origin, 'Expo must advertise the LAN bundle at the QR host, not loopback');
  return { manifestUrl, bundleUrl };
}

test('phone QR shares one linked app over LAN and stops it on close, then opens a standalone Expo app by itself', { timeout: 240_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-phone-qr-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unsealDirs({ root: profileGuidance({ profile: data }) });
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const call = async (tool, input) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 900));
    return body;
  };
  const page = await browser.newPage({ viewport: { width: 1180, height: 1020 } });
  const screenshots = process.env.JENZI_E2E_SCREENSHOTS;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const shot = (target, name) => screenshots && target.screenshot({ path: join(screenshots, name) });

  const { id } = await call('apps.create', { name: 'Fieldnotes', platform: 'linked' });
  await page.goto(shell.url + '/live-preview?app=' + id);
  await page.getByRole('heading', { name: 'Fieldnotes', exact: true }).waitFor();
  // Both opens on its Web face. Only one face shows at a time, so the web task is added first, then the
  // owner opens the Phone face, which starts the QR by itself.
  const faces = page.getByRole('tablist', { name: 'Preview face' });
  const web = page.frameLocator('iframe[title="React web preview"]');
  await web.getByRole('heading', { name: /Small steps/ }).waitFor({ timeout: 70_000 });
  await web.getByRole('textbox', { name: 'New task' }).fill('Added from the web');
  await web.getByRole('button', { name: 'Add task' }).click();
  await web.getByRole('checkbox', { name: 'Added from the web' }).waitFor();
  await faces.getByRole('tab', { name: 'Phone', exact: true }).click();
  const qr = await readQr(page);
  const addresses = Object.values(networkInterfaces()).flat().filter((entry) => !entry.internal && entry.family === 'IPv4');
  assert.ok(addresses.some((entry) => entry.address === qr.hostname), 'QR must use a real local network address');
  assertQrPort(qr);
  assertPlainExpoUrl(qr);
  const panel = page.getByRole('region', { name: 'Real phone preview' });
  assert.match(await panel.getByRole('link', { name: 'App Store' }).getAttribute('href'), /^https:\/\/apps.apple.com\//);
  assert.match(await panel.getByRole('link', { name: 'Google Play' }).getAttribute('href'), /^https:\/\/play.google.com\//);
  await panel.getByText(/iPhone needs the same Expo account/).waitFor();
  await shot(page, 'jenzi-phone-qr-linked.png');
  // Expo Go's first request after the manifest is its packager status check at the bare host and port.
  assert.equal(await (await fetch(metro(qr, '/status'))).text(), 'packager-status:running');

  const { manifestUrl, bundleUrl } = await openManifest(qr, 'android');
  const multipart = await fetch(manifestUrl, { headers: { ...nativeHeaders('android'), accept: 'multipart/mixed' } });
  assert.equal(multipart.status, 200);
  assert.match(multipart.headers.get('content-type'), /^multipart\/mixed;.*boundary=/);
  assert.ok((await multipart.text()).includes('"launchAsset"'), 'Expo Go can negotiate its native manifest format');
  const bundle = await fetch(bundleUrl, { headers: nativeHeaders('android'), signal: AbortSignal.timeout(65_000) });
  assert.equal(bundle.status, 200, (await bundle.clone().text()).slice(0, 1500));
  const source = await bundle.text();
  // EXPO_PUBLIC_BOARD_API is inlined into the native bundle: a plain LAN address beside Metro, with no secret path.
  const boardApi = [...source.matchAll(new RegExp('http://' + qr.hostname.replaceAll('.', '\\.') + ':(\\d+)(?!\\d)', 'g'))]
    .find(([, port]) => port !== qr.port)?.[0];
  assert.ok(boardApi, 'Native bundle must actually use a LAN board at the QR host');
  const board = new URL('/board', boardApi);
  const asset = source.match(/["']?httpServerLocation["']?\s*:\s*"([^"]*unstable_path=[^"]*)"[^}]*?["']?scales["']?\s*:\s*\[\s*(\d+(?:\.\d+)?)[^\]]*\][^}]*?["']?hash["']?\s*:\s*"([^"]+)"[^}]*?["']?name["']?\s*:\s*"([^"]+)"[^}]*?["']?type["']?\s*:\s*"(png)"/);
  assert.ok(asset, 'The native bundle should describe a React Native image asset');
  const [, assetDirectory, scale, hash, name, type] = asset;
  const image = new URL(assetDirectory + '/' + name + (scale === '1' ? '' : '@' + scale + 'x') + '.' + type + '?platform=android&hash=' + hash, metro(qr));
  const png = await fetch(image);
  assert.equal(png.status, 200, png.ok ? undefined : 'Expo Go could not fetch ' + image.pathname + image.search + ' — ' + (await png.text()).slice(0, 480));
  assert.match(png.headers.get('content-type'), /^image\/png/);
  const endpoint = async (url, command) => {
    const response = await fetch(url, command && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const task = (await endpoint(board)).tasks.find((row) => row.title === 'Added from the web');
  assert.ok(task, 'Phone sees the web task');
  await endpoint(board, { type: 'toggle', id: task.id });

  // The Board route serves only the Board, not Jenzi's own API.
  for (const path of ['/api/tools/call', '/status', '/package.json']) assert.equal((await fetch(new URL(path, board))).status, 404, path);
  await page.getByRole('button', { name: closeLabel }).click();
  await expectStopped(metro(qr, '/status'));
  await expectStopped(manifestUrl);
  await expectStopped(board);
  await page.getByRole('button', { name: showLabel }).click();
  const reopened = await readQr(page);
  assertPlainExpoUrl(reopened);
  // Back on the Web face, the phone's toggle shows on the web page, and leaving the Phone face stops sharing.
  await faces.getByRole('tab', { name: 'Web', exact: true }).click();
  await web.getByRole('checkbox', { name: task.title, checked: true }).waitFor();
  await expectStopped(metro(reopened, '/status'));
  await page.close();

  const single = await call('apps.create', { name: 'Standalone', platform: 'expo' });
  // An existing app on a fresh profile can have source but no approved SDK download yet.
  const src = join(data, single.id, 'files', 'src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'hooks.ts'), 'export const useName = () => "Standalone Expo native proof";');
  await writeFile(join(src, 'App.tsx'),
    "import { Text } from 'react-native'; import { useName } from './hooks'; export default function App() { return <Text>{useName()}</Text>; }");
  const workspace = await browser.newPage({ viewport: { width: 990, height: 970 } });
  await workspace.goto(shell.url + '/workspace?app=' + single.id);
  await workspace.getByRole('tab', { name: 'Preview' }).click();
  const approval = workspace.frameLocator('iframe[title="Expo download approval"]');
  await approval.getByRole('button', { name: 'Download once' }).waitFor();
  assert.equal(await workspace.getByRole('button', { name: showLabel }).isDisabled(), true);
  const blocked = await workspace.evaluate(async (id) => {
    const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'workspace.phone_preview', input: { id } }) });
    return { status: response.status, body: await response.json() };
  }, single.id);
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.error, /approval card/);
  await approval.getByRole('button', { name: 'Cancel' }).click();
  await workspace.close();
  const sdk = 'sdk-' + expoDependencies.expo;
  const localSdk = process.env.JENZI_TEST_EXPO_SDK ?? join(homedir(), '.jenzi', 'workspace', 'expo', sdk);
  await cp(localSdk, join(data, 'expo', sdk), { recursive: true, mode: 2,
    filter: (path) => dirname(path) !== localSdk || !basename(path).startsWith('build-') });
  const warmWorkspace = await browser.newPage({ viewport: { width: 990, height: 970 } });
  await warmWorkspace.goto(shell.url + '/workspace?app=' + single.id);
  await warmWorkspace.getByRole('tab', { name: 'Preview' }).click();
  // Owner 12-10: an Expo app's phone panel shows the QR by itself, with no Show click.
  const solo = await readQr(warmWorkspace);
  assertPlainExpoUrl(solo);
  await warmWorkspace.getByRole('button', { name: closeLabel }).waitFor();
  await shot(warmWorkspace, 'jenzi-phone-qr-standalone.png');
  const ios = await openManifest(solo, 'ios');
  const native = await fetch(ios.bundleUrl, { headers: nativeHeaders('ios'), signal: AbortSignal.timeout(65_000) });
  assert.equal(native.status, 200, (await native.clone().text()).slice(0, 1500));
  assert.match(await native.text(), /Standalone Expo native proof/);
  await shell.close();
  shell = undefined;
  await warmWorkspace.getByText(/Phone preview stopped/).waitFor();
  await expectStopped(metro(solo, '/status'));
});

async function expectStopped(url) {
  for (let i = 0; i < 40; i++) {
    const result = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    if (!result || result.status === 404 || result.status === 410) return;
    await new Promise((done) => setTimeout(done, 150));
  }
  assert.fail('Phone preview stayed reachable after its owner closed it');
}


test('agent shows the QR panel, LAN starts only after the owner clicks Start, agent stop revokes it', { timeout: 155_000 }, async t => {
  const { url, call, page, send, turn } = await actionFixture(t, { previewListeners: true });
  const { id } = await call('apps.create', { name: 'Agent phone QR', platform: 'linked' });
  const route = '/workspace?app=' + id;
  const caller = await page(route);
  const other = await caller.context().newPage();
  await other.goto(url + route);
  // Both opens Preview on its Web face, with no phone panel until someone picks Phone.
  const webFace = tab => tab.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Web', exact: true, selected: true });
  await webFace(caller).waitFor({ timeout: 45_000 });
  await caller.getByRole('tab', { name: 'Code' }).click();
  await webFace(other).waitFor({ timeout: 45_000 });
  let starts = 0;
  caller.on('request', request => {
    if (request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool === 'workspace.phone_preview') starts++;
  });
  const action = (value) => ({ toolId: 'workspace.phone_qr', input: { action: value } });
  const show = action('show');
  const status = action('status');
  const stop = action('stop');
  const phoneRoute = route + '&tab=preview&phone=1';
  const { results: [shown], events } = await send(caller, [show, { toolId: 'apps.open', input: { appId: id, tab: 'Phone' } }]);
  assert.deepEqual(toolOutput(shown, show.toolId), { status: 'pending', route: phoneRoute });
  assert.deepEqual(events.filter(({ kind }) => kind === 'window').map(({ data }) => data), [{ type: 'navigate', route: phoneRoute, actor: 'agent' }]);
  const start = caller.getByRole('button', { name: 'Start phone preview', exact: true });
  await start.waitFor();
  assert.equal(await other.getByRole('button', { name: 'Start phone preview', exact: true }).count(), 0);
  assert.equal(await caller.getByRole('img', { name: 'Phone preview QR code' }).count(), 0);
  assert.equal(starts, 0);
  assert.deepEqual(toolOutput((await turn([status], id)).results[0], status.toolId), { status: 'stopped' });

  await start.click();
  const qr = await readQr(caller);
  assert.equal(starts, 1);
  assertQrPort(qr);
  assertPlainExpoUrl(qr);
  assert.equal((await fetch(metro(qr, '/status'))).status, 200);
  assert.deepEqual(toolOutput((await turn([status], id)).results[0], status.toolId), { status: 'ready' });

  const unrelated = await call('apps.create', { name: 'Unrelated phone app', platform: 'expo' });
  const unrelatedTurn = await turn([stop, status], unrelated.id);
  assert.deepEqual(toolOutput(unrelatedTurn.results[0], stop.toolId), { status: 'stopped' });
  assert.deepEqual(toolOutput(unrelatedTurn.results[1], status.toolId), { status: 'sdk-required' });
  assert.equal((await fetch(metro(qr, '/status'))).status, 200, 'A different app cannot stop this QR lease');

  const stopped = await send(caller, [stop, status]);
  assert.deepEqual(stopped.results.map(result => toolOutput(result, stop.toolId)), [{ status: 'stopped' }, { status: 'stopped' }]);
  await expectStopped(metro(qr, '/status'));
  await caller.getByText(/Phone preview stopped/).waitFor();
  assert.equal(await caller.getByRole('img', { name: 'Phone preview QR code' }).count(), 0);
  const windowless = await turn([show], id);
  assert.equal(toolOutput(windowless.results[0], show.toolId).route, phoneRoute);
  assert.equal(windowless.events.some(({ kind }) => kind === 'window'), false);
  assert.equal(starts, 1);
});
