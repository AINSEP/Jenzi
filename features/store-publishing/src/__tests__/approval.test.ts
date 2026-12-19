import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { prepare, type Plan } from '../server/approval.ts';
import { nextStep, observed, type Receipt } from '../server/status.ts';
import { dispatch } from '../server/dispatch.ts';

function fixture(): Plan {
  const appId = randomUUID();
  return { ownerId: 'owner', windowId: randomUUID(), effect: 'manual', target: 'internal-draft',
    state: { store: 'google-play-publishing', appId, schemaVersion: 2, stateRevision: 4,
      plugin: { version: '0.1.0', digest: 'c'.repeat(64) }, firstConsoleUpload: false, evidence: null,
      credential: { accountRef: 'fixture-play', ready: true, revision: randomUUID() } },
    build: { attachmentId: randomUUID(), sourceRevision: 'a'.repeat(64), buildHash: 'b'.repeat(64),
      profile: 'store', buildNumber: 1, identifier: 'org.fixture.one', format: 'aab' },
    tab: { appId, tabId: '1', origin: 'http://127.0.0.1:5501', pageRevision: '1',
      accountRef: 'fixture-play', handoff: false, pending: ['manual'] } };
}

test('a single-use card claims a private snapshot only while every bound field matches', () => {
  const original = fixture();
  for (const part of [[], ['state'], ['state', 'plugin'], ['state', 'credential'], ['tab'], ['build']]) {
    const fields = (plan: Plan) => part.reduce<Record<string, unknown>>((value, key) => value[key] as Record<string, unknown>, { ...plan });
    for (const key of Object.keys(fields(original))) {
      const changed = structuredClone(original);
      const target = part.length ? fields(changed) : changed as unknown as Record<string, unknown>;
      const pending = prepare(changed);
      target[key] = 'changed';
      assert.throws(() => pending.claim(changed, 'confirm'), /changed/, part.concat(key).join('.'));
      assert.throws(() => pending.claim(original, 'confirm'), /consumed/);
    }
  }
  const denied = prepare(original);
  assert.throws(() => denied.claim(original, 'deny'));
  assert.throws(() => denied.claim(original, 'confirm'), /consumed/);
  let now = 1;
  const expired = prepare(original, () => now);
  now += 90_000;
  assert.throws(() => expired.claim(original, 'confirm'));
  const allowed = prepare(original);
  const claimed: { requestId: string; plan: Plan } = allowed.claim(structuredClone(original), 'confirm');
  assert.notEqual(claimed.plan, original);
  assert.deepEqual(claimed.plan, original);
  assert.throws(() => allowed.claim(original, 'confirm'), /consumed/);
});

test('a lost EAS response blocks retry until matching worker and console readbacks arrive', async () => {
  const plan = fixture();
  plan.effect = 'draft';
  plan.state.firstConsoleUpload = true;
  plan.state.evidence = { effect: 'manual', outcome: 'draft', buildNumber: 1, buildHash: 'f'.repeat(64), requestId: randomUUID() };
  plan.build.buildNumber = 2;
  assert.equal(nextStep(plan.state, plan.build), 'draft');
  const saved: string[] = [];
  const sent: Receipt[] = [];
  const unknown = await dispatch({ plan, requestId: randomUUID() }, {
    async submit(receipt, key) {
      assert.equal(key, 'fixture');
      sent.push(receipt);
      throw new Error('Lost response.');
    },
    browser: async () => assert.fail('No fallback browser dispatch'),
    read: async () => assert.fail('Cannot confirm an interrupted call'),
  }, async () => 'fixture', async state => {
    saved.push(state.evidence!.outcome);
    return { ...state, stateRevision: state.stateRevision + 1 };
  });
  assert.deepEqual(saved, ['pending', 'unknown']);
  assert.equal(sent.length, 1);
  const receipt = sent[0];
  const console = { ...receipt, outcome: 'draft' as const };
  for (const worker of [null, { ...receipt, appId: randomUUID() }, { ...receipt, buildNumber: 3 }]) {
    const stale = await observed(unknown, async () => ({ worker, console }));
    assert.equal(stale.evidence?.outcome, 'unknown');
    assert.equal(nextStep(stale, plan.build), null);
  }
  const verified = await observed(unknown, async () => ({ worker: receipt, console }));
  assert.equal(verified.evidence?.outcome, 'draft');
  assert.equal(nextStep(verified, plan.build), null);
  assert.equal(nextStep(verified, { ...plan.build, buildNumber: 3, buildHash: 'a'.repeat(64) }), 'draft');
});
