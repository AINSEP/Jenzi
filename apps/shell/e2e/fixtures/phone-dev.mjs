import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expoDependencies } from '../../server/starter.ts';
import { actionFixture } from '../action-fixture.mjs';
import { assertBrowserRequest, browserTab } from '../browser-tab.mjs';
import { fakeExpoInstall } from '../fake-expo-install.mjs';
import { readQr } from '../phone-preview.mjs';
import { useFixturePorts } from '../sandbox-shell.mjs';

const cli = log => `
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }) + '\\n');
void import(${JSON.stringify(new URL('./phone-metro.mjs', import.meta.url).href)});`;

async function openClient(url, receive) {
  const socket = new WebSocket(url);
  socket.addEventListener('message', event => receive(JSON.parse(event.data), socket));
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  return socket;
}

// RN's JSPackagerClient.kt and RCTPackagerConnection.mm have different /message queries.
// Their inspector peers independently identify the device and the running Expo Go app.
async function connectPhone(t, port, platform) {
  const android = platform === 'android';
  const app = android ? 'host.exp.exponent' : 'host.exp.Exponent';
  const name = android ? 'Atlas' : 'Birch';
  const device = android ? '123451' : '123452';
  const base = 'ws://127.0.0.1:' + port;
  const received = [];
  const query = new URLSearchParams(android ? { device: name, app, clientid: 'ReactNativeDevSupport' } : { role: 'ios' });
  const messages = await openClient(base + '/message?' + query, message => received.push(message));
  const closed = once(messages, 'close');
  t.after(() => messages.close());
  const inspector = await openClient(base + '/inspector/device?' + new URLSearchParams({ device, name, app }), (frame, socket) => {
    if (frame.event !== 'getPages') return;
    socket.send(JSON.stringify({ event: 'getPages', payload: [{
      id: '1', app, title: app + ' (' + name + ')', description: 'Hermes [C++ connection]',
      capabilities: { nativePageReloads: true, nativeSourceCodeFetching: true, supportsMultipleDebuggers: true },
    }] }));
  });
  t.after(() => inspector.close());
  const signal = AbortSignal.timeout(5000);
  const targets = async () => (await fetch('http://127.0.0.1:' + port + '/json/list', { signal })).json();
  while (!(await targets()).some(page => page.reactNative.logicalDeviceId === device)) await delay(25, undefined, { signal });
  return { name, received, closed, target: device + '-1', close() { inspector.close(); messages.close(); } };
}

/** Run the real owner shell and phone launcher against an isolated loopback CLI. */
export async function phoneDev(t, { source, browser = false, shellOptions } = {}) {
  useFixturePorts(t, '5760-5769');
  const fx = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
    selectFixtureModel: 'claude-sonnet-4-5', shellOptions });
  const { id } = await fx.call('apps.create', { name: 'Phone controls', platform: 'expo', phoneStarter: true });
  const expo = join(fx.profile, 'expo');
  const log = join(fx.scratch, 'phone-starts.jsonl');
  const launches = async () => (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  await fakeExpoInstall(join(expo, 'sdk-' + expoDependencies.expo), { cli: cli(log) });
  if (source) {
    const { revision } = await fx.call('workspace.read_source', { id });
    await fx.call('workspace.write_files', { id, revision, files: { 'mobile/src/App.tsx': source } });
  }
  const path = '/workspace?app=' + id + '&tab=preview';
  const tab = browser ? await browserTab(fx, '/apps') : await fx.page(path);
  if (browser) {
    const [preview] = await Promise.all([
      tab.waitForRequest(request => request.url() === fx.url + '/api/tools/call' && request.method() === 'POST'
        && request.postDataJSON()?.tool === 'workspace.phone_preview'),
      tab.goto(fx.url + path),
    ]);
    await assertBrowserRequest(preview);
  }
  const panel = tab.getByRole('region', { name: 'Real phone preview' });
  let port;
  async function start() {
    const qr = await readQr(tab, 20_000);
    port = Number(qr.port);
    const root = join(expo, 'phone');
    // Beside each session folder are its lock and notes.
    const sessions = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
    assert.equal(sessions.length, 1);
    return { port, cwd: await realpath(join(root, sessions[0], 'mobile')) };
  }
  return { ...fx, tab, panel, id, start, launches, connect: platform => connectPhone(t, port, platform) };
}
