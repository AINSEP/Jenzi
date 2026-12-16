import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { phoneDev } from './fixtures/phone-dev.mjs';

const timeout = { timeout: 75_000 };
const button = (panel, name) => panel.getByRole('button', { name, exact: true });
const wait = { timeout: 10_000 };

async function eventually(observe, expected) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await observe();
    if (result) return result;
    await delay(50);
  }
  assert.fail(expected);
}

// Expo 58 interactiveActions.js. Check the packets delivered to the phone, independently
// of Jenzi's shell response. The buttons must also reach a second connected phone.
for (const [name, method, command] of [
  ['Reload', 'reload'],
  ['Element inspector', 'sendDevCommand', 'toggleElementInspector'],
  ['Performance monitor', 'sendDevCommand', 'togglePerformanceMonitor'],
  ['Open dev menu', 'devMenu'],
]) {
  test('Phone panel sends ' + name + ' to connected Expo Go clients', timeout, async t => {
    const fx = await phoneDev(t);
    await fx.start();
    const first = await fx.connect('android');
    const second = await fx.connect('ios');
    await button(fx.panel, name).click(wait);
    for (const client of [first, second]) {
      const packet = await eventually(() => client.received[0], client.name + ' did not receive ' + method);
      assert.equal(packet.version, 2);
      assert.equal(packet.method, method);
      if (command) assert.deepEqual(packet.params, { name: command });
    }
    assert.equal(first.received.length, 1);
    assert.equal(second.received.length, 1);
    assert.equal(await fx.panel.getByRole('button', { name: /fast refresh/i }).count(), 0);
  });
}

test('Open dev tools asks the active Metro to launch the connected inspector target', timeout, async t => {
  const fx = await phoneDev(t);
  const { cwd } = await fx.start();
  const client = await fx.connect('android');
  const launches = () => readFile(join(cwd, 'debugger.log'), 'utf8');
  assert.equal(await launches(), '');
  await button(fx.panel, 'Open dev tools').click(wait);
  const posted = await eventually(launches, 'Metro received no POST /open-debugger for the active page');
  assert.equal(posted, client.target + '\n');
});

test('connected phones show each device and its platform, and disappear on disconnect and Stop', timeout, async t => {
  const fx = await phoneDev(t);
  await fx.start();
  const first = await fx.connect('android');
  const second = await fx.connect('ios');
  const row = client => fx.panel.getByRole('listitem').filter({ hasText: client.name });
  await row(first).filter({ hasText: /Android/i }).waitFor(wait);
  await row(second).filter({ hasText: /iPhone|iOS/i }).waitFor(wait);
  first.close();
  await row(first).waitFor({ state: 'hidden', ...wait });
  assert.ok(await row(second).isVisible());
  await button(fx.panel, 'Stop phone preview').click();
  await second.closed;
  await row(second).waitFor({ state: 'hidden', ...wait });
  for (const name of ['Reload', 'Open dev tools', 'Open dev menu', 'Performance monitor', 'Element inspector']) {
    const action = button(fx.panel, name);
    assert.ok(!await action.isVisible() || await action.isDisabled(), name + ' still enabled after Stop');
  }
});

test('a captured Reload cannot target a different app or outlive its phone session', timeout, async t => {
  const fx = await phoneDev(t);
  const other = await fx.call('apps.create', { name: 'Other phone app', platform: 'expo', phoneStarter: true });
  await fx.start();
  const client = await fx.connect('android');
  const sent = [];
  fx.tab.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/tools/call')) return;
    const body = request.postDataJSON();
    if (body?.input?.id === fx.id && /reload/i.test(JSON.stringify(body))) sent.push(body);
  });
  await button(fx.panel, 'Reload').click(wait);
  await eventually(() => client.received.length, 'The positive control must reach the device first');
  assert.equal(sent.length, 1, 'Expected one app-scoped shell request for Reload');
  const [{ tool, input }] = sent;
  async function refused(id) {
    const result = await fx.request(tool, { ...input, id });
    assert.ok(result.status >= 400 && result.status < 500, 'Expected a scoped refusal, got ' + result.status);
  }
  await refused(other.id);
  await button(fx.panel, 'Stop phone preview').click();
  await client.closed;
  await refused(fx.id);
  assert.deepEqual(client.received.map(packet => packet.method), ['reload']);
});
