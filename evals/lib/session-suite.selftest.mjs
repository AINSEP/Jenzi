import assert from 'node:assert/strict';
import test from 'node:test';
import { restrictAgentAccess } from './agent-access.mjs';
import { runSession } from './session-suite.mjs';

test('serial cases share the profile and browser and a dirty reset skips only its case', async () => {
  const profileCalls = [];
  const browserCalls = [];
  const exercised = [];
  const results = [];
  let reset = 0;
  const profile = {
    async reset() { reset++; },
    async state() {
      return { apps: reset === 2 ? ['leftover-app'] : [], runs: reset === 2 ? ['open-run'] : [],
        approvals: reset === 2 ? 1 : 0, chats: [], trash: [], previewViews: [], previews: { sharedAppIds: [], owned: [] } };
    },
    async close() { profileCalls.push('close'); },
  };
  const browser = { async close() { browserCalls.push('close'); } };
  const cases = ['first', 'dirty', 'last'].map(id => ({ id }));
  await runSession(cases, {
    async openProfile() { profileCalls.push('open'); return profile; },
    async openBrowser() { browserCalls.push('open'); return browser; },
    async runCase(input) {
      assert.equal(input.profile, profile);
      assert.equal(input.browser, browser);
      exercised.push(input.item.id);
      input.result.turns = 2;
    },
    onResult(result) { results.push(result); },
  });
  assert.deepEqual(profileCalls, ['open', 'close']);
  assert.deepEqual(browserCalls, ['open', 'close']);
  assert.deepEqual(exercised, ['first', 'last']);
  assert.deepEqual(results.map(result => [result.id, result.status, result.turns]),
    [['first', 'pass', 2], ['dirty', 'fail', 0], ['last', 'pass', 2]]);
  assert.match(results[1].error, /leftover-app.*open-run.*"approvals":1/);
  assert.equal(reset, 5);
});

test('a saved case result names the failed check without the reply or form text it compared', async () => {
  const results = [];
  let reset = 0;
  const dirty = { id: 'app-1', name: 'private-leftover-name' };
  const profile = {
    async reset() { reset++; },
    async state() {
      return { apps: reset === 5 ? [dirty] : [], runs: [], approvals: 0, chats: [], trash: [], previewViews: [],
        previews: { sharedAppIds: [], owned: [] } };
    },
    async close() {},
  };
  const failures = {
    reply: () => assert.match('private-reply-text', /expected/),
    form: () => assert.deepEqual({ email: 'private-form-value' }, {}, 'Saved entry differs'),
    leftover: () => {},
    locator: () => { throw new Error('locator.click: Timeout 5ms exceeded.\nCall log:\n  - <input value="private-typed-value">'); },
  };
  await runSession(Object.keys(failures).map(id => ({ id })), {
    openProfile: async () => profile,
    openBrowser: async () => ({ async close() {} }),
    async runCase({ item }) { failures[item.id](); },
    onResult(result) { results.push(result); },
  });
  assert.doesNotMatch(JSON.stringify(results), /private-/);
  assert.match(results[0].error, /match.*session-suite\.selftest\.mjs:\d+/s);
  assert.match(results[1].error, /Saved entry differs/);
  assert.match(results[2].error, /Leftover state: .*app-1/);
  assert.match(results[3].error, /Timeout 5ms exceeded/);
});

test('AI cases run with full CLI access off, except on an engine that needs it to run at all', async () => {
  const run = async engine => {
    const switches = {};
    await restrictAgentAccess({ engine, agents: [{ id: 'claude' }, { id: 'antigravity', fullCliAccessOnly: true }],
      call: async (tool, { key, value }) => { assert.equal(tool, 'chat.behavior.set'); switches[key] = value; } });
    return Object.values(switches);
  };
  const bounded = await run('claude');
  assert.ok(bounded.length > 0 && bounded.every(value => value === false), 'every Agent permissions switch is off');
  assert.deepEqual(await run('antigravity'), []);
});
