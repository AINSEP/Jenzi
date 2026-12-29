import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { restrictAgentAccess } from './agent-access.mjs';
import { report } from './report.mjs';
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

test('saved reports locate the trace beside the report files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-report-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const trace = join(dir, 'trace.sqlite');
  const result = { id: 'fixture', status: 'pass', ms: 0, runs: [], evidence: [], warnings: [], incidents: [] };
  report(dir, { scenario: 'fixture', engine: 'fixture', trace, cases: [result] }, result);

  const json = await readFile(join(dir, 'result.json'), 'utf8');
  const markdown = await readFile(join(dir, 'report.md'), 'utf8');
  assert.deepEqual(
    {
      resultTrace: JSON.parse(json).trace,
      reportTrace: markdown.match(/^Trace · `([^`]+)`$/m)?.[1],
      includesAbsolutePath: [json, markdown].some(content => content.includes(dir)),
    },
    { resultTrace: 'trace.sqlite', reportTrace: 'trace.sqlite', includesAbsolutePath: false },
    'both reports should use the run-relative trace filename',
  );
});

test('saved eval receipts omit raw trace error text', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-report-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const trace = join(dir, 'trace.sqlite');
  const receipt = { agent_id: 'fixture', model: 'fixture', trace_id: 'fixture-turn', outcome: 'failed' };
  const runRow = { ...receipt, error_message: 'unsaved form value from the fixture' };
  const result = { id: 'fixture', status: 'pass', ms: 0, runs: [runRow], evidence: [], warnings: [], incidents: [] };
  report(dir, { scenario: 'fixture', engine: 'fixture', trace, cases: [result] }, result);

  const json = await readFile(join(dir, 'result.json'), 'utf8');
  const markdown = await readFile(join(dir, 'report.md'), 'utf8');
  assert.doesNotMatch(json + markdown, /unsaved form value from the fixture/, 'raw trace errors belong only in the trace');
  assert.deepEqual(JSON.parse(json).cases[0].runs, [receipt]);
  assert.equal(result.runs[0].error_message, 'unsaved form value from the fixture');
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
