import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

test('only the launched shell page can use the local API', { timeout: 75_000 }, async t => {
  useFixturePorts(t, '5820-5829');
  const { url, page, restartShell, sessionHeaders } = await actionFixture(t, { sandbox: true });
  const body = JSON.stringify({ tool: 'apps.list', input: {} });
  const headers = { origin: url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const local = await fetch(url + '/api/tools/call', { method: 'POST', headers, body });
  assert.equal(local.status, 403, 'a local client can supply both Host and Origin');
  const entry = await fetch(url + '/agent-chat', { headers });
  assert.equal(entry.headers.get('set-cookie'), null, 'public HTML must not issue a session');
  for (const path of ['/api/ai-providers/settings', '/api/plugins/test/surfaces', '/api/plugin-assets/test/view/main.js']) {
    assert.equal((await fetch(url + path, { headers })).status, 403, path);
  }
  const tab = await page();
  const apps = await tab.evaluate(async body => {
    const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (!response.ok) throw new Error('Shell request failed ' + response.status);
    return response.json();
  }, body);
  assert.deepEqual(apps, []);
  const previous = sessionHeaders();
  assert.equal((await fetch(url + '/api/tools/call', { method: 'POST', body,
    headers: { ...headers, ...previous, origin: 'https://other.invalid' } })).status, 403);
  await tab.close();
  await restartShell();
  const stale = await fetch(url + '/api/tools/call', { method: 'POST', body, headers: { ...headers, ...previous } });
  assert.equal(stale.status, 403, 'restarting on the same port invalidates the old session');
});
