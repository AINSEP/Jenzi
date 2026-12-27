import assert from 'node:assert/strict';
import { savedError } from './report.mjs';
import { readFile } from 'node:fs/promises';

export async function readSuite(file, { cloud, handsets }) {
  const plan = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(Number.isSafeInteger(plan.seconds) && plan.seconds > 0, 'Expected a positive turn budget');
  assert.ok(plan.cases.length >= 15 && plan.cases.length <= 30, 'Expected 15–30 suite cases');
  assert.equal(new Set(plan.cases.map(item => item.id)).size, plan.cases.length, 'Expected unique case IDs');
  for (const item of plan.cases) {
    assert.match(item.id, /^[a-z0-9][a-z0-9-]*$/);
    assert.ok(item.turns.length >= 2 && item.turns.length <= 8 && item.turns.every(turn => turn.say?.trim()), item.id);
    assert.ok(item.checks.includes('trace'), 'Each suite case must check its trace');
    assert.ok(Array.isArray(item.tools) && item.tools.every(group => Array.isArray(group) && group.length),
      'Expected tool groups for ' + item.id);
    if (item.checks.includes('everyday-work')) {
      assert.ok(item.turns.some(turn => turn.expect), 'Expected an observable everyday outcome for ' + item.id);
    } else {
      assert.ok(new Set(item.tools.flat()).size >= 2, 'Expected cross-tool evidence for ' + item.id);
    }
  }
  const skip = item => Boolean(item.macOnly && (cloud || item.handset && !handsets));
  return { ...plan, cases: plan.cases.filter(item => !skip(item)), skipped: plan.cases.filter(skip) };
}

async function resetAndVerify(profile) {
  await profile.reset();
  const state = await profile.state();
  const { apps, chats, runs, approvals, previews, previewViews, trash } = state;
  assert.ok(!apps.length && !chats.length && !runs.length && !approvals &&
    !trash.length && !previewViews.length && !previews.sharedAppIds.length && !previews.owned.length, 'Leftover state: ' + JSON.stringify(state, (key, value) => value?.id ?? value));
}

export async function runSession(cases, { openProfile, openBrowser, runCase, onResult }) {
  const profile = await openProfile();
  try {
    const browser = await openBrowser();
    try {
      for (const item of cases) {
        const started = Date.now();
        const result = { id: item.id, status: 'fail', turns: 0, checked: [], evidence: [],
          warnings: [], approvals: [], runs: [], incidents: [] };
        try {
          await resetAndVerify(profile);
          await runCase({ profile, browser, item, result });
          result.status = result.unverified?.length ? 'unverified' : 'pass';
        } catch (error) {
          result.error = savedError(error);
          try { await resetAndVerify(profile); }
          catch (retry) { result.cleanupErrors = [savedError(retry)]; }
        }
        result.ms = Date.now() - started;
        await onResult(result);
      }
      await resetAndVerify(profile);
    } finally { await browser.close(); }
  } finally { await profile.close(); }
}
