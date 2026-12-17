import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindSecrets } from '../server/composition/slices/secrets.ts';
import { actionFixture } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab, openBrowserTab } from './browser-tab.mjs';

const fixture = t => actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
const timeout = { timeout: 90_000 };
const posted = tool => response => response.url().endsWith('/api/tools/call') &&
  response.request().method() === 'POST' && response.request().postDataJSON()?.tool === tool;

test('a normal browser locks local access, keeps its session on reload and unlocks only after confirmation', timeout, async t => {
  const fx = await fixture(t);
  const page = await openBrowserTab(fx, '/settings?tab=agents');
  page.setDefaultTimeout(12_000);
  const lock = page.getByRole('button', { name: 'Lock local access', exact: true });
  const [locked] = await Promise.all([page.waitForResponse(posted('settings.local_access.set')), lock.click()]);
  await assertBrowserRequest(locked.request(), false);
  assert.equal(locked.status(), 200);
  const token = page.getByLabel('MCP token', { exact: true });
  const first = await token.inputValue();
  assert.ok(first.length >= 32);
  assert.ok(!(await page.evaluate(() => document.cookie)).includes('jenzi_session_'));
  const [refresh] = await Promise.all([page.waitForResponse(posted('settings.local_access.session')), page.reload()]);
  await assertBrowserRequest(refresh.request());
  assert.equal(refresh.status(), 200);
  assert.ok((await token.inputValue()) === first, 'The browser should retain the same launch-scoped token');
  await page.getByRole('button', { name: 'Unlock local access' }).click();
  const allow = page.frameLocator('iframe[title="Confirm action"]').getByRole('button', { name: 'Allow once' });
  await allow.waitFor();
  assert.deepEqual(await fx.call('settings.local_access.get', {}), { mode: 'locked' });
  const [answer] = await Promise.all([page.waitForResponse(posted('workspace.confirmation_answer')), allow.click()]);
  await assertBrowserRequest(answer.request());
  assert.equal(answer.status(), 200);
  await lock.waitFor();
  assert.deepEqual(await fx.call('settings.local_access.get', {}), { mode: 'open' });
});

test('a locked browser can reveal and mask draft credentials and saves them write-only', timeout, async t => {
  const fx = await fixture(t);
  const page = await browserTab(fx, '/secrets');
  const value = 'synthetic-' + randomUUID();
  const field = page.getByLabel('Secret value', { exact: true });
  await page.getByLabel('Scope', { exact: true }).selectOption({ label: 'Jenzi (all projects)' });
  await page.getByLabel('Secret name', { exact: true }).fill('BROWSER_TEST');
  await field.fill(value);
  for (const [action, type] of [['Show', 'text'], ['Hide', 'password']]) {
    await page.getByRole('button', { name: action + ' Secret value', exact: true }).click();
    assert.equal(await field.getAttribute('type'), type);
    assert.ok(await field.inputValue() === value);
  }
  const [saved] = await Promise.all([page.waitForResponse(posted('secrets.save')),
    page.getByRole('button', { name: 'Save secret', exact: true }).click()]);
  await assertBrowserRequest(saved.request());
  assert.equal(saved.status(), 200);
  assert.ok(!(await saved.text()).includes(value));
  const row = page.getByRole('row', { name: /BROWSER_TEST/ });
  await row.waitFor();
  await page.reload();
  await row.waitFor();
  assert.match(await row.innerText(), /••••/);
  assert.ok(!(await page.content()).includes(value));
  assert.ok(!(await readFile(join(fx.profile, 'secrets.json'), 'utf8')).includes(value));
  assert.ok(await bindSecrets(fx.profile, () => fx.call('apps.list', {})).openForTool({ name: 'BROWSER_TEST' }) === value);
});

// Direct HTTP probes are deliberately separate from browser successes. A browser
// cookie proves a session, but it cannot turn a foreign or bearer request into owner input.
for (const mode of ['open', 'locked']) {
  test(mode + ' owner routes reject malformed requests, cross-site calls and bearer credentials', timeout, async t => {
    const fx = await fixture(t);
    const { id } = await fx.call('apps.create', { name: 'Boundary', platform: 'react' });
    const { revision } = await fx.call('workspace.read_source', { id });
    const session = mode === 'locked' ? await fx.request('settings.local_access.set', { mode })
      : await fx.request('settings.local_access.get', {});
    assert.equal(session.status, 200);
    const { mcpToken } = await session.json();
    const cookie = session.headers.get('set-cookie')?.split(';')[0];
    if (mode === 'locked') assert.ok(cookie && mcpToken);
    const same = { origin: fx.url, 'sec-fetch-site': 'same-origin' };
    const valid = cookie ? { ...same, cookie } : same;
    const post = (tool, input, headers, contentType = 'application/json') => fetch(fx.url + '/api/tools/call', {
      method: 'POST', headers: { 'content-type': contentType, ...headers }, body: JSON.stringify({ tool, input }),
    });
    const invalid = [
      { ...valid, origin: 'https://foreign.invalid' }, { ...valid, origin: 'null' },
      { ...valid, 'sec-fetch-site': 'cross-site' }, { ...valid, 'sec-fetch-site': 'same-site' },
      { ...valid, authorization: 'Bearer ' + (mcpToken ?? 'test') },
      { ...valid, 'sec-fetch-site': 'none' }, { 'sec-fetch-site': 'same-origin', ...(cookie && { cookie }) },
    ];
    if (cookie) invalid.push(same, { ...same, cookie: cookie + '-wrong' }, { ...same, authorization: 'Bearer ' + mcpToken });
    const guarded = [
      ['settings.local_access.session', {}], ['settings.local_access.set', { mode: 'locked' }],
      ['settings.chat_edits.set', { enabled: false, previous: true }],
      ['secrets.save', { name: 'BLOCKED_SECRET', value: 'synthetic-only' }],
      ['shipping.cloudflare_connection', { id }], ['shipping.providers', { id }],
      ['workspace.run_tests', { id, windowId: randomUUID() }], ['workspace.add_code_checks', { id, revision }],
      ['expo.dev_build_usage', { id }],
    ];
    const denied = [];
    for (const [tool, input] of guarded) {
      for (const [index, headers] of invalid.entries()) {
        const result = await post(tool, input, headers);
        if (result.status !== 403 || result.headers.has('set-cookie')) denied.push([tool, index, result.status]);
        await result.body?.cancel();
      }
    }
    assert.deepEqual(denied, [], 'Unexpected admission by operation and request index');
    assert.equal((await post('settings.local_access.session', {}, valid, 'text/plain')).status, 415);
    assert.deepEqual(await fx.call('secrets.list', {}), []);
    assert.deepEqual(await fx.call('settings.chat_edits.get', {}), { enabled: true });
    assert.deepEqual(await fx.call('settings.local_access.get', {}), { mode });
  });
}
