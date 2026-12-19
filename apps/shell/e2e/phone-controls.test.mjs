import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { assertBrowserRequest } from './browser-tab.mjs';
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

test('Metro receives the exact loopback inspector Origin and rejected handshakes back off before recovery', timeout, async t => {
  const fx = await phoneDev(t);
  const { cwd, port } = await fx.start();
  await writeFile(join(cwd, 'reject-inspector-twice'), '');
  const attempts = async () => (await readFile(join(cwd, 'inspector-upgrades.jsonl'), 'utf8'))
    .trim().split('\n').filter(Boolean).map(JSON.parse);
  const client = await fx.connect('ios');
  const expected = 'http://127.0.0.1:' + port;
  const first = await eventually(async () => (await attempts())[0], 'The shell never attempted a Metro inspector upgrade');
  assert.equal(first.origin, expected, 'Metro rejects an inspector handshake with missing or incorrect Origin');
  // The platform is available only after the accepted socket exchanges real inspector frames.
  await fx.panel.getByRole('button', { name: client.name + ' · iOS', exact: true }).waitFor({ timeout: 20_000 });
  const rows = await attempts();
  assert.deepEqual(rows.map(row => row.accepted), [false, false, true]);
  assert.deepEqual(rows.map(row => row.origin), [expected, expected, expected]);
  assert.ok(rows.every(row => row.path === '/inspector/debug?device=123452&page=1'));
  const gaps = rows.slice(1).map((row, i) => Math.round(row.at - rows[i].at));
  t.diagnostic(JSON.stringify({ inspectorAttempts: rows.length, retryMs: gaps }));
  assert.ok(gaps[0] >= 1900 && gaps[1] >= 3900, 'Rejected inspector upgrades must back off beyond the 1s discovery poll');
});

async function reload(fx, client, browser) {
  const row = fx.panel.getByRole('listitem').filter({ hasText: client.name });
  await row.waitFor(wait);
  const [request] = await Promise.all([
    fx.tab.waitForRequest(request => request.url() === fx.url + '/api/tools/call' && request.method() === 'POST'
      && request.postDataJSON()?.tool === 'workspace.phone_control', wait),
    button(fx.panel, 'Reload').click(wait),
  ]);
  if (browser) await assertBrowserRequest(request);
  const body = request.postDataJSON();
  assert.equal(body.input.id, fx.id);
  assert.equal(body.input.action, 'reload');
  assert.match(body.input.sessionId, /^[a-f0-9-]{36}$/i);
  const packet = await eventually(() => client.received[0], 'Reload did not reach the connected phone');
  assert.equal(packet.method, 'reload');
  return body;
}

test('a locked browser sees connected phones and controls its own session without launcher headers', timeout, async t => {
  const fx = await phoneDev(t, { browser: true });
  await fx.start();
  for (const name of ['Reload', 'Element inspector', 'Performance monitor', 'Open dev menu']) {
    await button(fx.panel, name).waitFor(wait);
  }
  const phone = await fx.connect('android');
  const body = await reload(fx, phone, true);
  await button(fx.panel, 'Open dev tools').waitFor(wait);
  const { mcpToken } = await fx.call('settings.local_access.session', {});
  assert.ok(mcpToken, 'The delegated probe needs a valid bearer');
  const forged = { origin: fx.url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  for (const headers of [forged, { ...forged, authorization: 'Bearer ' + mcpToken }]) {
    const response = await fetch(fx.url + '/api/tools/call', { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(response.status, 403, 'Only an owner session may operate the connected phone');
  }
  assert.deepEqual(phone.received.map(packet => packet.method), ['reload']);
});

for (const browser of [false, true]) {
  test((browser ? 'Browser' : 'Desktop') + ' restarts Metro with a cleared cache only on explicit request', timeout, async t => {
    const fx = await phoneDev(t, { browser });
    const before = await fx.start();
    const controls = fx.panel.getByRole('group', { name: 'Controls for all connected phones' });
    const name = 'Restart and clear cache';
    await button(controls, name).waitFor(wait);
    const labels = (await controls.getByRole('button').allTextContents()).map(label => label.trim());
    assert.ok(labels.includes('Reload'));
    assert.equal(labels[labels.indexOf('Reload') + 1], name);
    const first = await fx.connect('android');
    const previous = await reload(fx, first, browser);
    const clearFlags = async () => (await fx.launches()).map(run => run.args.filter(arg => arg === '--clear').length);
    assert.deepEqual(await clearFlags(), [0], 'Reload must not restart or clear Metro');
    await button(controls, name).click(wait);
    await first.closed;
    const after = await fx.start();
    assert.notEqual(after.cwd, before.cwd);
    const second = await fx.connect('ios');
    const current = await reload(fx, second, browser);
    assert.notEqual(current.input.sessionId, previous.input.sessionId);
    const refused = await fx.tab.evaluate(async body => {
      const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body) });
      return response.status;
    }, previous);
    assert.ok(refused >= 400 && refused < 500, 'An expired session must not operate the replacement');
    assert.deepEqual(second.received.map(packet => packet.method), ['reload']);
    assert.deepEqual(await clearFlags(), [0, 1], 'One owner click must start exactly one fresh Metro with --clear');
  });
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
