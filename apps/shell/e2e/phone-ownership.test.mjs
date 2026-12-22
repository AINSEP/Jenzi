import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest } from './browser-tab.mjs';
import { phoneDev } from './fixtures/phone-dev.mjs';
import { readQr } from './phone-preview.mjs';

const timeout = { timeout: 90_000 };
const qr = tab => tab.getByRole('img', { name: 'Phone preview QR code' });
const status = port => fetch('http://127.0.0.1:' + port + '/status', { signal: AbortSignal.timeout(1500) });

async function expectRelease(phone, pid) {
  const signal = AbortSignal.timeout(10_000);
  let closed = false;
  void phone.closed.then(() => { closed = true; });
  while (!signal.aborted) {
    try { process.kill(pid, 0); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      if (closed) return;
    }
    await delay(80);
  }
  assert.fail('Leaving Preview did not release both the connected phone and the original Metro child');
}

for (const leave of ['Code', 'another page', 'close tab']) {
  test('a browser releases its live phone preview on ' + leave, timeout, async t => {
    const fx = await phoneDev(t, { browser: true });
    const { port } = await fx.start();
    const phone = await fx.connect('ios');
    const [{ pid }] = await fx.launches();
    assert.equal(await (await status(port)).text(), 'packager-status:running');
    if (leave === 'Code') await fx.tab.getByRole('tab', { name: 'Code', exact: true }).click();
    else if (leave === 'another page') await fx.tab.goto(fx.url + '/apps');
    else await fx.tab.close();
    await expectRelease(phone, pid);
    await assert.rejects(status(port), error => error.cause?.code === 'ECONNREFUSED');
    assert.equal((await fx.launches()).length, 1, 'Navigation must not start another Metro');
  });
}

test('reloading Preview reattaches the browser to the same Metro and connected phone until the owner stops it', timeout, async t => {
  const fx = await phoneDev(t, { browser: true });
  const { port } = await fx.start();
  const phone = await fx.connect('ios');
  const [{ pid }] = await fx.launches();
  const device = fx.panel.getByRole('button', { name: /Birch.*iOS/i });
  await device.waitFor({ timeout: 10_000 });
  await fx.tab.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(Number((await readQr(fx.tab, 15_000)).port), port);
  const stop = fx.panel.getByRole('button', { name: 'Stop phone preview', exact: true });
  await stop.waitFor({ timeout: 5000 });
  await device.waitFor({ timeout: 10_000 });
  assert.deepEqual((await fx.launches()).map(run => run.pid), [pid]);
  assert.equal(await (await status(port)).text(), 'packager-status:running');
  // A cached QR cannot deliver a command to the original, still-open phone socket.
  await fx.panel.getByRole('button', { name: 'Open dev menu', exact: true }).click();
  const deadline = Date.now() + 5000;
  while (!phone.received.length && Date.now() < deadline) await delay(50);
  assert.deepEqual(phone.received.map(frame => frame.method), ['devMenu']);
  await stop.click();
  await expectRelease(phone, pid);
  await qr(fx.tab).waitFor({ state: 'hidden', timeout: 5000 });
  await assert.rejects(status(port), error => error.cause?.code === 'ECONNREFUSED');
});

test('the assistant names the other app using the phone and leaves both phones connected until the owner switches', timeout, async t => {
  const fx = await phoneDev(t, { browser: true });
  const { port } = await fx.start();
  const [{ pid }] = await fx.launches();
  const phones = [await fx.connect('android'), await fx.connect('ios')];
  const other = await fx.call('apps.create', { name: 'Pocket notes', platform: 'expo', phoneStarter: true });
  const tab = await fx.sibling(fx.tab, '/workspace?app=' + other.id + '&tab=code');
  const toolId = 'workspace.phone_qr';
  const actions = ['status', 'restart', 'start', 'stop', 'status'];
  const { results, events } = await fx.send(tab, actions.map(action => ({ toolId, input: { action } })),
    'Check the phone slot, try restarting, starting and stopping only Pocket notes, then report its status.');
  assert.equal(events.some(event => event.kind === 'window' && event.data.type === 'confirmation'), false);
  assert.deepEqual((await fx.launches()).map(run => run.pid), [pid]);
  assert.equal(Number((await readQr(fx.tab, 5000)).port), port);
  await fx.panel.getByRole('button', { name: 'Open dev menu', exact: true }).click({ timeout: 5000 });
  const deadline = Date.now() + 5000;
  while (phones.some(phone => !phone.received.length) && Date.now() < deadline) await delay(50);
  for (const phone of phones) assert.deepEqual(phone.received.map(frame => frame.method), ['devMenu']);
  const references = new Set();
  for (const [index, action] of actions.entries()) {
    const result = results[index];
    const reply = result.isError
      ? result.content.filter(item => item.type === 'text').map(item => item.text).join(' ')
      : JSON.stringify(toolOutput(result, toolId));
    assert.ok(!/ERR-0000|exp:\/\/|https?:\/\/|session-[a-z0-9]+|Atlas|Birch|\/Users\//i.test(reply), 'Leaked private phone details or placeholder error');
    if (action === 'status') assert.equal(toolOutput(result, toolId).status, 'busy');
    assert.match(reply, /Phone controls/);
    assert.doesNotMatch(reply, /session changed|current revision|tool could not finish/i);
    if (action !== 'status') assert.match(reply, /stop|switch/i);
    for (const reference of reply.match(/ERR-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}/g) ?? []) references.add(reference);
  }
  for (const reference of references) {
    const lookup = 'system_read_server_logs';
    const { results: [result] } = await fx.turn([{ toolId: lookup, input: { contains: reference }, read: true }], other.id);
    assert.deepEqual(toolOutput(result, lookup).entries.map(row => row.errorId), [reference]);
  }
});

test('a second browser app identifies the busy phone preview and waits for an explicit owner stop', timeout, async t => {
  const fx = await phoneDev(t, { browser: true });
  const { port } = await fx.start();
  const phone = await fx.connect('android');
  const [{ pid }] = await fx.launches();
  const other = await fx.call('apps.create', { name: 'Pocket notes', platform: 'expo', phoneStarter: true });
  const tab = await fx.sibling(fx.tab, '/apps');
  const [attempt] = await Promise.all([
    tab.waitForRequest(request => request.method() === 'POST' && request.url() === fx.url + '/api/tools/call'
      && request.postDataJSON()?.tool === 'workspace.phone_preview'),
    tab.goto(fx.url + '/workspace?app=' + other.id + '&tab=preview'),
  ]);
  await assertBrowserRequest(attempt);
  const panel = tab.getByRole('region', { name: 'Real phone preview' });
  await panel.getByRole('alert').waitFor({ timeout: 10_000 });
  // One error block with Retry, and no QR placeholder beside it.
  assert.deepEqual([await panel.getByRole('alert').count(), await panel.getByRole('button', { name: 'Retry', exact: true }).count(),
    await panel.getByText(/QR code appears here/).count()], [1, 1, 0]);
  assert.equal(await (await status(port)).text(), 'packager-status:running');
  assert.equal((await fx.launches()).length, 1);
  assert.equal(Number((await readQr(fx.tab, 5000)).port), port);
  assert.equal(await qr(tab).count(), 0);
  const reply = await attempt.response();
  assert.ok([400, 409].includes(reply.status()), 'A busy preview is a recoverable conflict, HTTP ' + reply.status());
  const message = await panel.innerText();
  assert.match(message, /Phone controls/);
  assert.match(message, /stop/i);
  assert.doesNotMatch(message, /ERR-|could not finish|\/Users\/|session-[a-z0-9]+/i);
  await panel.getByRole('button', { name: /stop/i }).click({ timeout: 5000 });
  await expectRelease(phone, pid);
  await qr(fx.tab).waitFor({ state: 'hidden', timeout: 5000 });
  // The owner can now start this app, either as part of the confirmed switch or separately.
  const start = panel.getByRole('button', { name: /start phone preview|^retry$/i });
  await qr(tab).or(start).first().waitFor({ timeout: 15_000 });
  if (await start.isVisible()) await start.click();
  await readQr(tab, 20_000);
  const launches = await fx.launches();
  assert.equal(launches.length, 2);
  assert.notEqual(launches[1].pid, pid);
});
