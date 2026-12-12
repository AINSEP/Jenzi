import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const json = { 'content-type': 'application/json' };
const body = JSON.stringify({ tool: 'apps.list', input: {} });
const post = (url, headers = {}) => fetch(url + '/api/tools/call', { method: 'POST', headers: { ...json, ...headers }, body });
const foreign = 'https://other.invalid';
const get = 'settings.local_access.get';
const set = 'settings.local_access.set';
const change = mode => ({ toolId: set, input: { mode } });

function upgrade(url, headers, path = '/api/tools/call') {
  return new Promise((resolve, reject) => {
    const req = request(url + path, { headers: { connection: 'Upgrade', upgrade: 'websocket',
      'sec-websocket-key': randomBytes(16).toString('base64'), 'sec-websocket-version': '13', ...headers } });
    req.on('response', res => { res.resume(); resolve(res.statusCode); });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('Upgrade was not answered')));
    req.end();
  });
}

async function rejectedSites(url, auth = {}) {
  for (const headers of [{ origin: foreign }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' },
    { origin: url, 'sec-fetch-site': 'same-site' }]) {
    assert.equal((await post(url, { ...auth, ...headers })).status, 403);
    assert.equal(await upgrade(url, { ...auth, ...headers }), 403);
  }
  // Vite also recognizes its own protocols at the root, even with HMR disabled.
  assert.equal(await upgrade(url, { ...auth, origin: foreign, 'sec-websocket-protocol': 'vite-ping' }, '/'), 403);
  const preflight = await fetch(url + '/api/tools/call', { method: 'OPTIONS',
    headers: { origin: foreign, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
  assert.equal(preflight.status, 403);
  for (const name of ['access-control-allow-origin', 'access-control-allow-private-network']) assert.equal(preflight.headers.has(name), false);
}

test('open by default accepts local JSON without Origin or credentials and rejects foreign sites', async t => {
  useFixturePorts(t, '5820-5829');
  const { url } = await actionFixture(t, { sandbox: true });
  const local = await post(url);
  assert.equal(local.status, 200);
  assert.equal(local.headers.has('set-cookie'), false);
  assert.equal((await post(url, { 'sec-fetch-site': 'none' })).status, 200);
  assert.equal((await post(url, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post(url, { 'content-type': 'application/json; charset=utf-8' })).status, 200);
  assert.equal(await upgrade(url, { host: 'foreign.invalid' }), 403);
  const untrusted = await fetch(url + '/api/tools/call', { method: 'POST',
    headers: { ...json, origin: url, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ tool: 'settings.local_access.session', input: {} }) });
  assert.equal(untrusted.status, 403);
  assert.equal(untrusted.headers.has('set-cookie'), false);
  await rejectedSites(url);
});

test('locking from Settings gives only the shell an HttpOnly cookie and shows a launch-scoped MCP token', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5820-5829');
  const { url, page, restartShell, profile } = await actionFixture(t, { sandbox: true });
  const tab = await page('/settings?tab=agents');
  await tab.getByRole('button', { name: 'Lock local access', exact: true }).click({ timeout: 15_000 });
  const field = tab.getByLabel('MCP token', { exact: true });
  await field.waitFor();
  const token = await field.inputValue();
  assert.ok(token.length >= 32);
  const cookies = await tab.context().cookies(url + '/api/tools/call');
  assert.ok(cookies.some(c => c.httpOnly && c.sameSite === 'Strict' && c.expires === -1));
  const cookie = cookies.find(c => c.name.startsWith('jenzi_session_'));
  assert.equal((await post(url, { cookie: cookie.name + '=' + cookie.value })).status, 200);
  assert.equal((await post(url, { authorization: 'Bearer invalid' })).status, 403);
  const headers = { origin: url, 'sec-fetch-site': 'same-origin' };
  assert.equal((await post(url, headers)).status, 403, 'Host and Origin alone do not authenticate a locked request');
  assert.equal(await upgrade(url, headers), 403);
  assert.equal(await upgrade(url, { 'sec-websocket-protocol': 'vite-hmr' }, '/'), 403);
  assert.equal((await fetch(url + '/agent-chat', { headers })).headers.has('set-cookie'), false);
  for (const path of ['/api/ai-providers/settings', '/api/plugins/test/surfaces', '/api/plugin-assets/test/view/main.js']) {
    assert.equal((await fetch(url + path, { headers })).status, 403, path);
  }
  const auth = { authorization: 'Bearer ' + token };
  assert.equal((await post(url, auth)).status, 200);
  assert.equal((await post(url, { ...auth, 'content-type': 'text/plain' })).status, 415);
  const bearerSession = await fetch(url + '/api/tools/call', { method: 'POST', headers: { ...json, ...headers, ...auth },
    body: JSON.stringify({ tool: 'settings.local_access.session', input: {} }) });
  assert.equal(bearerSession.status, 403);
  assert.equal(bearerSession.headers.has('set-cookie'), false);
  await rejectedSites(url, auth);
  assert.equal(await tab.evaluate(async body => (await fetch('/api/tools/call',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, body), 200);
  await tab.close();
  await writeFile(join(profile, 'local-access.json'), '{"mode":"open"}');
  await restartShell();
  assert.equal((await post(url)).status, 403, 'a file edit is not an approved unlock');
  assert.equal((await post(url, auth)).status, 403, 'a restart rotates the token');
  const fresh = await page('/settings?tab=agents');
  await fresh.getByLabel('MCP token', { exact: true }).waitFor();
  await fresh.getByRole('button', { name: 'Unlock local access' }).click();
  await fresh.frameLocator('iframe[title="Confirm action"]').getByRole('button', { name: 'Allow once' }).click();
  await fresh.getByRole('button', { name: 'Lock local access', exact: true }).waitFor();
  assert.equal((await post(url)).status, 200);
});

test('the agent locks without approval but only a confirmed unlock persists', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5820-5829');
  const { page, send, turn, url, restartShell, request, log } = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const read = { toolId: get, input: {}, read: true };
  const tab = await page('/agent-chat');
  const { results, events } = await send(tab, [read, change('locked'), read], 'Lock local access.');
  assert.equal(events.some(frame => frame.kind === 'window' && frame.data.type === 'confirmation'), false);
  await tab.waitForURL(url + '/settings?tab=agents');
  const token = await tab.getByLabel('MCP token', { exact: true }).inputValue();
  assert.ok(token.length >= 32);
  assert.equal(JSON.stringify([events, await log()]).includes(token), false, 'no token in the turn or scripted agent log');
  assert.equal((await post(url, { authorization: 'Bearer ' + token })).status, 200);
  assert.ok((await tab.context().cookies(url + '/api/tools/call')).some(c => c.httpOnly && c.sameSite === 'Strict'));
  await tab.close();
  assert.deepEqual(toolOutput(results[0], get), { mode: 'open' });
  assert.deepEqual(toolOutput(results[1], set), { mode: 'locked' });
  assert.deepEqual(toolOutput(results[2], get), { mode: 'locked' });
  proveTool(t, get, 'lobby');
  proveTool(t, set, 'lobby');
  assert.equal((await request(set, { mode: 'open' })).ok, false);
  for (const decision of ['deny', 'approve']) {
    const answer = await turn([change('open')], undefined, { onApproval: card => {
      assert.match(card.html, /Unlock local access/);
      return decision;
    } });
    assert.equal(answer.approvals, 1);
    assert.equal((await post(url)).status, decision === 'approve' ? 200 : 403);
  }
  await restartShell();
  assert.equal((await post(url)).status, 200);
});
