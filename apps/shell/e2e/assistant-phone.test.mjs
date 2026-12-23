import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { connectBridge } from './fixtures/phone-bridge.mjs';
import { phoneDev } from './fixtures/phone-dev.mjs';
import { phonePng, phoneSource } from './fixtures/phone-runtime.mjs';
import { assertPlainExpoUrl, assertQrPort, readQr } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const toolId = 'workspace.phone_qr';
const step = action => ({ toolId, input: { action } });

test('the assistant gets a next step when a new app cannot share a phone QR', { timeout: 95_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const expo = await fx.call('apps.create', { name: 'New phone app', platform: 'expo' });
  const web = await fx.call('apps.create', { name: 'New web app', platform: 'react' });
  const phoneTurn = await fx.turn([step('start')], expo.id);
  const phone = toolOutput(phoneTurn.results[0], toolId);
  assert.equal(phone.status, 'sdk-required');
  assert.match(phone.message, /owner.*Phone preview.*approve.*SDK/i);
  const webTurn = await fx.turn([step('start')], web.id);
  const result = webTurn.results[0];
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result.content), /Web Preview.*mobile face/i);
});

// Only the Expo executable is a fixture. Record what the real runner launched and
// which native bundles it fetched, independently of the assistant's status reply.
const metro = log => `
const fs = require('node:fs');
const record = event => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(event) + '\\n');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]);
const source = fs.readFileSync('src/App.tsx', 'utf8');
record({ event: 'start', args, port, source, host: process.env.REACT_NATIVE_PACKAGER_HOSTNAME });
require('node:http').createServer((req, res) => {
  const platform = req.headers['expo-platform'];
  if (req.url === '/status') return res.end('packager-status:running');
  if (req.url === '/' && platform) return res.end(JSON.stringify({
    launchAsset: { url: 'http://127.0.0.1:' + port + '/index.bundle?platform=' + platform },
  }));
  if (req.url === '/index.bundle?platform=' + platform) {
    record({ event: 'bundle', platform });
    return res.end(source);
  }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log('Waiting on http', args.includes('--clear') ? 'cold fixture' : 'warm fixture'));
`;

test('the assistant starts and restarts its phone preview without prompts, clearing Metro only on restart',
  { timeout: 105_000 }, async t => {
    useFixturePorts(t, '5770-5779');
    const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
      selectFixtureModel: true, previewListeners: true });
    const { id } = await f.call('apps.create', { name: 'Pocket Steps', platform: 'expo' });
    const read = () => f.call('workspace.read_source', { id });
    const path = 'mobile/src/App.tsx';
    const source = 'export default function App() { return null; }';
    const first = await f.call('workspace.write_files', { id, revision: (await read()).revision,
      files: { [path]: source, 'core/hooks.ts': 'export {};' } });
    const sdk = join(f.profile, 'expo', 'sdk-' + expoDependencies.expo);
    const log = join(f.scratch, 'metro.jsonl');
    await writeFile(log, '');
    const events = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
    const starts = async () => (await events()).filter(row => row.event === 'start');
    async function action(name) {
      const result = await f.turn([step(name)], id, { onApproval: () => {
        assert.fail('Phone preview ' + name + ' unexpectedly asked for approval');
      } });
      assert.equal(result.approvals, 0);
      const output = toolOutput(result.results[0], toolId);
      assert.doesNotMatch(JSON.stringify(output), /exp:\/\/|https?:\/\/|"token"/i);
      return output;
    }

    assert.equal((await action('start')).status, 'sdk-required');
    assert.equal((await action('restart')).status, 'sdk-required');
    await assert.rejects(readFile(join(sdk, '.installed')), { code: 'ENOENT' });
    assert.deepEqual(await events(), []);
    await fakeExpoInstall(sdk, { cli: metro(log) });
    assert.deepEqual(await events(), []);
    assert.equal((await action('status')).status, 'stopped');

    let page;
    try {
      assert.equal((await action('start')).status, 'ready');
      assert.deepEqual(await action('status'), { status: 'ready', revision: first.revision.revisionId, stale: false });
      const nextSource = source + '\n// Saved after the first QR';
      // Ordinary edits now refresh in place. A native dependency change still needs a restart.
      const manifest = JSON.parse(first.files['mobile/package.json']);
      manifest.dependencies = { 'react-native': expoDependencies['react-native'] };
      await f.call('workspace.write_files', { id, revision: first.revision, files: {
        [path]: nextSource, 'mobile/package.json': JSON.stringify(manifest),
      } });
      const current = await read();
      assert.notEqual(current.revision.revisionId, first.revision.revisionId);
      assert.deepEqual(await action('status'), { status: 'ready', revision: first.revision.revisionId, stale: true });
      assert.equal((await starts()).length, 1);
      assert.equal((await action('restart')).status, 'ready');
      assert.deepEqual(await action('status'), { status: 'ready', revision: current.revision.revisionId, stale: false });
      const runs = await starts();
      assert.equal(runs.length, 2);
      assert.deepEqual(runs.map(run => run.source), [source, nextSource]);
      assert.deepEqual(runs.map(run => run.args.includes('--clear')), [false, true]);
      assert.deepEqual((await events()).map(row => row.platform ?? row.event),
        ['start', 'android', 'ios', 'start', 'android', 'ios']);
      const logs = await f.turn([{ toolId: 'workspace.phone_logs', input: {}, read: true }], id);
      const tail = toolOutput(logs.results[0], 'workspace.phone_logs');
      assert.equal(tail.running, true);
      assert.match(tail.logs, /cold fixture/);
      assert.doesNotMatch(tail.logs, /warm fixture/);
      proveTool(t, 'workspace.phone_logs', 'workspace');

      page = await f.page('/workspace?app=' + id + '&tab=preview');
      const qr = await readQr(page, 15_000);
      assertPlainExpoUrl(qr);
      assertQrPort(qr);
      assert.equal(qr.host, runs[1].host + ':' + runs[1].port);
      const panel = page.getByRole('region', { name: 'Real phone preview' });
      assert.equal(await panel.getAttribute('data-checked-revision'), current.revision.revisionId);
      assert.equal((await starts()).length, 2, 'Viewing the QR relaunched Metro');
    } finally {
      assert.equal((await action('stop')).status, 'stopped');
    }
    await page.getByRole('img', { name: 'Phone preview QR code' }).waitFor({ state: 'hidden' });
    assert.equal((await action('status')).status, 'stopped');
    proveTool(t, toolId, 'workspace');
  });

for (const transport of ['inspector', 'bridge']) {
  test('phone ' + transport + ' reports the same redacted crash to the panel and both assistant tools',
    { timeout: 105_000 }, async t => {
      const fx = await phoneDev(t, { source: phoneSource });
      const { cwd, port } = await fx.start();
      const bridge = transport === 'bridge' ? await connectBridge(t, { cwd, port }) : undefined;
      if (bridge) {
        assert.equal(bridge.receipt.message, 'Missing trolley price');
        assert.equal(bridge.receipt.hasStack, true);
      } else await fx.connect('ios');

      const crash = fx.panel.getByRole('alert').filter({ hasText: 'Missing trolley price' });
      await crash.filter({ hasText: 'calculateSubtotal' }).waitFor({ timeout: 15_000 });
      const visible = await crash.locator('pre').textContent();
      assert.match(visible, /Missing trolley price/);
      assert.match(visible, /calculateSubtotal/);
      const privateText = /ghp_a{36}|\/Users\/owner/;
      assert.doesNotMatch(await fx.panel.innerText(), privateText);
      const steps = ['workspace.phone_logs', 'workspace.preview_status'].map(toolId => ({ toolId, input: {}, read: true }));
      async function inspect(tab) {
        const { results, events } = await fx.send(tab, steps, 'What just went wrong on this app’s phone?');
        assert.ok(!events.some(event => event.kind === 'window' && event.data.type === 'confirmation'));
        assert.doesNotMatch(JSON.stringify(results), privateText);
        return results.map((result, index) => toolOutput(result, steps[index].toolId));
      }
      const [tail, status] = await inspect(fx.tab);
      assert.match(tail.logs, /Fetching the trolley/);
      assert.ok(tail.logs.includes(visible), 'Phone logs lost the visible error or stack');
      const [error] = status.phone.runtimeErrors;
      assert.equal(error.message, visible);
      assert.equal(error.platform, 'ios');
      assert.ok(error.deviceId && tail.devices.some(device => device.id === error.deviceId));
      assert.doesNotMatch(JSON.stringify(status.runtimeErrors), /Missing trolley price|calculateSubtotal/);

      const other = await fx.call('apps.create', { name: 'Phone isolation', platform: 'expo', phoneStarter: true });
      const unrelated = await fx.page('/workspace?app=' + other.id + '&tab=code');
      const [otherLogs, otherStatus] = await inspect(unrelated);
      assert.doesNotMatch(JSON.stringify([otherLogs, otherStatus]), /trolley|calculateSubtotal/i);
      assert.deepEqual(otherStatus.phone.runtimeErrors, []);
      assert.ok(!JSON.stringify([otherLogs, otherStatus]).includes(error.deviceId));
      assert.equal(await crash.locator('pre').textContent(), visible);
      if (bridge) assert.equal(bridge.captures, 0);
      proveTool(t, 'workspace.phone_logs', 'workspace');
      proveTool(t, 'workspace.preview_status', 'workspace');
    });
}

test('the app assistant sees live phone errors, captures one device as an image and reloads its Metro session',
  { timeout: 120_000 }, async t => {
    const fx = await phoneDev(t, { source: phoneSource });
    const { cwd, port } = await fx.start();
    const bridge = await connectBridge(t, { cwd, port });
    // Expo Go can report a failure before the assistant connects, with no inspector attached.
    assert.equal(bridge.receipt.message, 'Missing trolley price');
    await fx.panel.getByRole('alert').filter({ hasText: 'Missing trolley price' }).waitFor({ timeout: 15_000 });
    const logs = { toolId: 'workspace.phone_logs', input: {}, read: true };
    const control = input => ({ toolId: 'workspace.phone_control', input });
    const sessionId = '$step0.sessionId';
    const target = '$step0.devices.0.id';
    const capture = { action: 'capture', sessionId, target };
    const { results, events } = await fx.send(fx.tab, [
      logs,
      control({ ...capture, sessionId: randomUUID() }),
      control({ ...capture, target: randomUUID() }),
      control({ action: 'reload', sessionId: randomUUID() }),
      control(capture),
      control({ action: 'reload', sessionId }),
    ], 'Read the phone errors, show me the connected screen, then reload the app.');
    const [tail, oldSession, lostDevice, oldReload, shot, reload] = results;
    const output = toolOutput(tail, logs.toolId);
    assert.equal(output.running, true);
    assert.match(output.sessionId, /^[a-f0-9-]{36}$/i);
    assert.equal(output.devices.length, 1);
    assert.ok(output.devices[0].id);
    assert.equal(output.devices[0].platform, 'ios');
    assert.match(output.logs, /Fetching the trolley/);
    assert.match(output.logs, /Only one trolley left/);
    assert.match(output.logs, /Missing trolley price/);
    assert.match(output.logs, /calculateSubtotal/);
    assert.doesNotMatch(JSON.stringify(output), /ghp_a{36}|\/Users\/owner|exp:\/\/|"token"/);
    for (const rejected of [oldSession, lostDevice, oldReload]) assert.equal(rejected.isError, true);
    assert.ok(!shot.isError);
    const images = shot.content.filter(block => block.type === 'image');
    assert.equal(images.length, 1);
    assert.equal(images[0].mimeType, 'image/png');
    assert.equal(images[0].data, phonePng);
    assert.ok(!JSON.stringify(shot.content.filter(block => block.type === 'text')).includes(phonePng));
    assert.ok(!JSON.stringify(events).includes(phonePng));
    assert.ok(!events.some(event => event.kind === 'window' && event.data.type === 'confirmation'));
    assert.equal(bridge.captures, 1);
    assert.ok(!reload.isError);
    const deadline = AbortSignal.timeout(5000);
    while (!bridge.commands.some(packet => packet.method === 'reload')) await delay(25, undefined, { signal: deadline });
    assert.equal(bridge.commands.filter(packet => packet.method === 'reload').length, 1);

    const outside = [
      control({ action: 'capture', sessionId: output.sessionId, target: output.devices[0].id }),
      control({ action: 'reload', sessionId: output.sessionId }),
    ];
    // A lobby can discover app tools in advance but cannot use them before binding a workspace.
    const lobby = await fx.page('/chat');
    const unbound = await fx.send(lobby, outside, 'Try controlling a phone without an active workspace.');
    for (const result of unbound.results) assert.ok(result.isError || /denied/i.test(JSON.stringify(result)));
    const other = await fx.call('apps.create', { name: 'Unrelated phone', platform: 'expo', phoneStarter: true });
    const tab = await fx.page('/workspace?app=' + other.id + '&tab=code');
    const foreign = await fx.send(tab, [...outside, logs]);
    assert.equal(foreign.results[0].isError, true);
    assert.equal(foreign.results[1].isError, true);
    assert.doesNotMatch(toolOutput(foreign.results[2], logs.toolId).logs, /trolley|calculateSubtotal/i);
    assert.equal(bridge.captures, 1);
    assert.equal(bridge.commands.filter(packet => packet.method === 'reload').length, 1);
    proveTool(t, 'workspace.phone_control', 'workspace');
  });

test('the assistant gets actionable text when no phone is connected or it disconnects during capture',
  { timeout: 120_000 }, async t => {
    const fx = await phoneDev(t, { source: phoneSource });
    const { cwd, port } = await fx.start();
    const logs = { toolId: 'workspace.phone_logs', input: {}, read: true };
    const capture = target => ({ toolId: 'workspace.phone_control', input: { action: 'capture', sessionId: '$step0.sessionId', target } });
    async function attempt(target) {
      const { results } = await fx.send(fx.tab, [logs, capture(target)], 'Capture the connected phone preview.');
      const [, result] = results;
      assert.equal(result.isError, true);
      assert.ok(result.content.length > 0);
      assert.ok(result.content.every(block => block.type === 'text'));
      return result.content.map(block => block.text).join('\n');
    }
    const absent = await attempt(randomUUID());
    const bridge = await connectBridge(t, { cwd, port, disconnectOnCapture: true });
    await fx.panel.getByRole('alert').filter({ hasText: 'Missing trolley price' }).waitFor();
    const disconnected = await attempt('$step0.devices.0.id');
    assert.equal(bridge.captures, 1);
    assert.match(absent, /no phone is connected.*preview.*connect a phone.*try again/i);
    assert.match(disconnected, /phone disconnected.*reconnect.*preview.*try again/i);
  });
