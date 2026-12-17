import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest } from './browser-tab.mjs';
import { androidDriver, privateOutput, serial } from './fixtures/android-driver.mjs';
import { phoneDev } from './fixtures/phone-dev.mjs';
import { phonePng } from './fixtures/phone-runtime.mjs';
import { readQr } from './phone-preview.mjs';

const toolId = 'workspace.android_phone';
const wait = { timeout: 8000 };
const timeout = { timeout: 100_000 };
const control = (region, name) => region.getByRole('button', { name, exact: true });
function unsupportedIPhone(reply) {
  assert.match(reply, /real iPhones? (?:are|is) not supported/i);
  assert.match(reply, /Expo bridge/i);
  assert.doesNotMatch(reply, /physical-iphone|_adb-tls-connect/i);
}

async function setup(t, browser) {
  const driver = androidDriver();
  const fx = await phoneDev(t, { browser, shellOptions: { androidPhoneRun: driver.run } });
  await fx.start();
  const region = fx.panel.getByRole('region', { name: 'Android via wireless debugging' });
  await region.waitFor(wait);
  assert.deepEqual(driver.calls, [], 'Opening a preview must never probe the owner’s device list');
  async function click(name) {
    const [response] = await Promise.all([
      fx.tab.waitForResponse(response => response.url() === fx.url + '/api/tools/call'
        && response.request().method() === 'POST' && response.request().postDataJSON().tool === toolId, wait),
      control(region, name).click(wait),
    ]);
    if (browser) await assertBrowserRequest(response.request());
    return response;
  }
  return { fx, region, click, ...driver };
}

test('locked browser pairs only the chosen wireless Android with this Expo session and fails closed on device changes', timeout, async t => {
  const { fx, region, click, calls, state } = await setup(t, true);
  assert.match(await region.innerText(), /iPhone.*(?:unsupported|not supported|cannot|can’t|unavailable)/i);
  state.installed = false;
  await click('List Android phones');
  await region.getByRole('alert').filter({ hasText: 'brew install android-platform-tools' }).waitFor(wait);
  state.installed = true;
  const list = await click('List Android phones');
  const { devices } = await list.json();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, 'Atlas Pixel');
  assert.doesNotMatch(JSON.stringify(devices), privateOutput);
  const { sessionId, id } = list.request().postDataJSON().input;
  assert.equal(id, fx.id);
  const target = devices[0].id;
  assert.ok(target && sessionId);
  const input = { id, sessionId, target, action: 'screenshot' };
  const before = calls.length;
  for (const change of [{}, { sessionId: randomUUID() }, { target: serial }, { target: 'physical-iphone' },
    { action: 'open', url: 'exp://attacker.invalid:5555' }, { action: 'shell', command: 'date' }]) {
    const response = await fx.request(toolId, { ...input, ...change });
    assert.ok(!response.ok);
    if (change.target === 'physical-iphone') unsupportedIPhone((await response.json()).error);
  }
  assert.equal(calls.length, before, 'Unapproved or forged targets must be rejected before invoking adb');
  const opened = await click('Open in Expo Go');
  assert.ok(opened.ok());
  const qr = await readQr(fx.tab, 5000);
  assert.deepEqual(calls.find(args => args[4] === 'am'), ['adb', '-s', serial, 'shell', 'am', 'start',
    '-a', 'android.intent.action.VIEW', '-d', "'" + qr.href + "'", '-p', 'host.exp.exponent']);
  await click('Screenshot');
  const shot = region.getByRole('img', { name: 'Android screenshot' });
  await shot.waitFor(wait);
  assert.equal(await shot.getAttribute('src'), 'data:image/png;base64,' + phonePng);
  await click('Read logs');
  await region.getByRole('log').filter({ hasText: 'Missing total' }).waitFor(wait);
  assert.doesNotMatch(await region.innerText(), privateOutput);
  const { mcpToken } = await fx.call('settings.local_access.session', {});
  assert.ok(mcpToken);
  const delegated = await fetch(fx.url + '/api/tools/call', {
    method: 'POST', body: JSON.stringify({ tool: toolId, input }),
    headers: { origin: fx.url, authorization: 'Bearer ' + mcpToken, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
  });
  assert.equal(delegated.status, 403);
  state.foreground = 'com.example.private';
  assert.ok(!(await fx.request(toolId, input)).ok);
  state.foreground = 'host.exp.exponent';
  state.transport++;
  assert.ok(!(await fx.request(toolId, input)).ok, 'Reconnection changed the transport behind the same IP and port');
  assert.equal(calls.filter(args => args.includes('screencap')).length, 1);
});

test('desktop and app assistant use the same approved Android and Agent Door gestures, scoped logs and screenshot', timeout, async t => {
  const { fx, click, calls, state, flows } = await setup(t, false);
  state.serial = 'adb-fixture-S908U-paired._adb-tls-connect._tcp';
  state.model = 'SM-S908U';
  const listed = await click('List Android phones');
  const { sessionId } = listed.request().postDataJSON().input;
  const [{ id: target, name }] = (await listed.json()).devices;
  assert.equal(name, 'SM-S908U');
  assert.notEqual(target, state.serial);
  assert.ok((await click('Open in Expo Go')).ok());
  const action = (action, args = {}) => ({ toolId, input: { action, sessionId, target, ...args } });
  const { results, events } = await fx.send(fx.tab, [
    { toolId, input: { action: 'list', sessionId } },
    action('open'), action('tap', { x: 15, y: 33 }),
    action('swipe', { x: 44, y: 255, toX: 67, toY: 81, durationMs: 300 }),
    action('type', { text: 'One cart' }), action('logs'), action('screenshot'),
  ], 'Reopen my app on the paired Android phone and inspect the checkout.');
  const [list, open, tap, swipe, type, logs, shot] = results;
  assert.equal(toolOutput(list, toolId).devices[0].id, target);
  assert.equal(toolOutput(list, toolId).devices[0].name, 'SM-S908U');
  assert.ok(!JSON.stringify(results).includes(state.serial));
  for (const result of [open, tap, swipe, type]) assert.ok(!result.isError);
  assert.equal(calls.filter(args => args[4] === 'am').length, 2);
  assert.deepEqual(flows, [
    [{ tapOn: { point: '15,33' } }],
    [{ swipe: { start: '44,255', end: '67,81', duration: 300 } }],
    [{ inputText: '$' + '{DOOR_VALUE}' }],
  ]);
  assert.ok(calls.some(args => args.includes('DOOR_VALUE=One cart')));
  assert.match(toolOutput(logs, toolId).logs, /Missing total/);
  assert.doesNotMatch(JSON.stringify(results), privateOutput);
  assert.deepEqual(shot.content.filter(block => block.type === 'image'), [{ type: 'image', mimeType: 'image/png', data: phonePng }]);
  assert.ok(!JSON.stringify(events).includes(phonePng));
  const count = calls.length;
  const invalid = await fx.send(fx.tab, [action('open', { url: 'exp://wrong.invalid' }),
    action('tap', { x: -5, y: 56 }), action('screenshot', { sessionId: randomUUID() }), action('screenshot', { target: serial }),
    action('screenshot', { target: state.serial }), action('screenshot', { target: 'physical-iphone' })]);
  for (const rejected of invalid.results) assert.ok(rejected.isError);
  unsupportedIPhone(JSON.stringify(invalid.results.at(-1)));
  assert.equal(calls.length, count);
  state.maestro = false;
  const input = { id: fx.id, sessionId, target };
  await fx.call(toolId, { ...input, action: 'tap', x: 7, y: 9 });
  await fx.call(toolId, { ...input, action: 'type', text: 'some words' });
  assert.deepEqual(calls.filter(args => args[4] === 'input'), [
    ['adb', '-s', state.serial, 'shell', 'input', 'tap', '7', '9'],
    ['adb', '-s', state.serial, 'shell', 'input', 'text', 'some%swords'],
  ]);
  assert.ok(!(await fx.request(toolId, { ...input, action: 'type', text: 'oh; pwd' })).ok);
  assert.equal(calls.filter(args => args[4] === 'input').length, 2);
  proveTool(t, toolId, 'workspace');
});
