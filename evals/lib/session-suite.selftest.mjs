import assert from 'node:assert/strict';
import test from 'node:test';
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
