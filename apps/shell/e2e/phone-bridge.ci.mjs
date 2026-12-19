import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { realpath, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertPlainExpoUrl, assertQrPort, openManifest, readQr } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const source = `import { useEffect } from 'react';
import { Platform, Text, View } from 'react-native';
export default function App() {
  useEffect(() => {
    console.log('Bridge mounted on ' + Platform.OS);
    const timer = setTimeout(function checkReceipt() {
      throw new Error('Jenzi missing receipt');
    }, 250);
    return () => clearTimeout(timer);
  }, []);
  return <View style={{ flex: 1, backgroundColor: '#26745e' }}><Text>Receipt preview</Text></View>;
}`;

// Only the CI runner controls its one disposable emulator. The shell sandbox
// doesn't get the Android SDK on PATH, and USB capture must reject emulators.
async function expoLauncher() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.platform, 'linux');
  const adb = join(process.env.ANDROID_HOME, 'platform-tools', 'adb');
  const env = { ...process.env };
  const run = async (...args) => (await promisify(execFile)(adb, args, { env, timeout: 30_000 })).stdout;
  const devices = (await run('devices')).trim().split(/\r?\n/).slice(1);
  assert.equal(devices.length, 1);
  assert.match(devices[0], /^emulator-\d+\s+device$/);
  const serial = devices[0].split(/\s/)[0];
  return async qr => {
    const result = await run('-s', serial, 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW',
      '-d', qr.href, 'host.exp.exponent');
    assert.match(result, /Status: ok/);
  };
}

async function preparePhone(fixture, id) {
  const tab = await fixture.page('/workspace?app=' + id + '&tab=preview');
  const approval = tab.locator('.expo-download-approval');
  await approval.locator('summary').click();
  const [response] = await Promise.all([
    tab.waitForResponse(reply => reply.url().endsWith('/api/tools/call')
      && reply.request().postDataJSON()?.tool === 'workspace.expo_answer', { timeout: 380_000 }),
    approval.frameLocator('iframe').getByRole('button', { name: 'Download once' }).click(),
  ]);
  assert.equal(response.status(), 200, await response.text());
  await approval.waitFor({ state: 'detached' });
  await tab.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Phone', exact: true }).click();
  const qr = await readQr(tab, 240_000);
  assertPlainExpoUrl(qr);
  assertQrPort(qr);
  await openManifest(qr, 'android');
  return { tab, qr };
}

test('Expo Go reports a thrown error to Jenzi and gives the assistant a native PNG',
  { timeout: 840_000 }, async t => {
    const openExpo = await expoLauncher();
    useFixturePorts(t, '5820-5829');
    const fx = await actionFixture(t, { scratchRoot: process.env.RUNNER_TEMP, sandbox: true,
      selectFixtureModel: 'claude-sonnet-4-5', previewListeners: true });
    await symlink(await realpath(join(dirname(process.execPath), 'npm')), join(fx.scratch, 'bin', 'npm'));
    const { id } = await fx.call('apps.create', { name: 'Receipt fixture', platform: 'linked' });
    const { revision } = await fx.call('workspace.read_source', { id });
    await fx.call('workspace.save_file', { id, revision, path: 'mobile/src/App.tsx', content: source });
    const { tab, qr } = await preparePhone(fx, id);
    await openExpo(qr);
    const panel = tab.getByRole('region', { name: 'Real phone preview' });
    await panel.getByRole('log').filter({ hasText: 'Bridge mounted on android' }).waitFor({ timeout: 120_000 });
    await panel.getByRole('alert').filter({ hasText: 'Jenzi missing receipt' }).waitFor({ timeout: 30_000 });
    await panel.getByRole('button', { name: / · Android$/ }).waitFor();
    const logs = { toolId: 'workspace.phone_logs', input: {}, read: true };
    const status = { toolId: 'workspace.preview_status', input: {}, read: true };
    const capture = { toolId: 'workspace.phone_control', input: {
      action: 'capture', sessionId: '$step0.sessionId', target: '$step0.devices.0.id',
    } };
    const { results } = await fx.send(tab, [logs, capture, status], 'Read the phone error and show the screen from this device.');
    const output = toolOutput(results[0], logs.toolId);
    assert.equal(output.running, true);
    assert.equal(output.devices.length, 1);
    assert.equal(output.devices[0].platform, 'android');
    assert.match(output.logs, /Bridge mounted on android/);
    assert.match(output.logs, /Jenzi missing receipt/);
    const errors = toolOutput(results[2], status.toolId).phone.runtimeErrors;
    const crash = errors.find(error => error.deviceId === output.devices[0].id);
    assert.equal(crash?.platform, 'android');
    assert.match(crash.message, /Jenzi missing receipt/);
    assert.ok(!results[1].isError, 'The assistant could not capture Expo Go.');
    const images = results[1].content.filter(block => block.type === 'image');
    assert.equal(images.length, 1);
    assert.equal(images[0].mimeType, 'image/png');
    const png = Buffer.from(images[0].data, 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const dimensions = await tab.evaluate(async data => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/png' }));
      const size = [image.width, image.height];
      image.close();
      return size;
    }, images[0].data);
    assert.ok(Math.min(...dimensions) >= 320, 'Expected a full Android screen');
    t.diagnostic(JSON.stringify({ platform: 'Android emulator', errorSeenInPanelAndLogs: true, pngBytes: png.length, dimensions }));
    await panel.getByRole('button', { name: 'Stop phone preview' }).click();
  });
