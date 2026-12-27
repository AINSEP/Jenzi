import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkPlan, checkPlanningTools, checkNoGeneratedTests, acknowledgeMockups, checkReview, recordStep, rotation, verifySourcePush } from './test-app-plan.mjs';

const plan = JSON.parse(await readFile(new URL('../scenarios/test-app.json', import.meta.url), 'utf8'));
test('Test App has one ordered case, no engine overrides and no missing steps', () => {
  checkPlan(plan, {});
  assert.deepEqual(plan.cases[0].turns.map((_, i) => rotation(i)),
    ['antigravity', 'claude', 'codex', 'antigravity', 'claude', 'codex', 'antigravity', 'claude']);
  for (const overrides of [{ engine: ['codex'] }, { model: 'auto' }, { headless: true }]) {
    assert.throws(() => checkPlan(plan, overrides));
  }
  const replacement = structuredClone(plan);
  replacement.cases[0].turns[0].say = 'Perform an unrelated action.';
  assert.throws(() => checkPlan(replacement, {}));
  const reordered = structuredClone(plan);
  reordered.cases[0].turns.reverse();
  assert.throws(() => checkPlan(reordered, {}));
  const result = { checked: [], evidence: [] };
  assert.throws(() => recordStep(result, 1, 'a', 'skipped plan'));
  recordStep(result, 0, 'a', 'plan');
  assert.throws(() => recordStep(result, 0, 'a', 'duplicate plan'));
  assert.throws(() => recordStep(result, 1, 'b', 'other app'));
  for (let i = 1; i <= 13; i++) recordStep(result, i, 'a', 'fixture evidence');
  assert.equal(result.checked.length, 14);
  assert.throws(() => recordStep(result, 14, 'a', 'extra step'));
});

test('creation before mockup review may only plan, never build', () => {
  const tools = ['apps.create', 'design.board.create', 'design.screen.add', 'design.screen.add'];
  checkPlanningTools(tools);
  for (const extra of ['apps.create', 'workspace.build', 'workspace.write_files', 'workspace.apply_starter']) {
    assert.throws(() => checkPlanningTools([...tools, extra]));
  }
  assert.throws(() => checkPlanningTools(tools.slice(0, -1)));
});

test('test-only acknowledgment requires two different rendered mockups on the same unchanged empty app', () => {
  const input = {
    app: { name: 'Test App', id: 'a', platform: 'react' },
    board: { id: 'b', revision: 1, screens: [
      { id: 'a', title: 'Orchard', frame: 'desktop', html: '<h1>Orchard</h1>' },
      { id: 'b', title: 'Harvest', frame: 'phone', html: '<h1>Harvest</h1>' },
    ] },
    source: { files: {}, revision: { revisionId: 'empty' } },
    captures: ['3'.repeat(64), '4'.repeat(64)],
  };
  const review = acknowledgeMockups(input);
  checkReview(review, input);
  for (const mutation of [
    data => data.captures.pop(), data => data.captures.fill('3'.repeat(64)),
    data => data.source.files['web/src/App.jsx'] = 'too early',
    data => data.app.name = 'Stillwave', data => data.app.id = 'sibling',
    data => data.board.revision++, data => data.board.screens[1].html += 'changed',
  ]) {
    const other = structuredClone(input);
    mutation(other);
    assert.throws(() => checkReview(review, other));
  }
});

test('fake GitHub proof rejects a missing phone face and a stale shared file', () => {
  const files = { 'core/counter.ts': 'shared', 'mobile/src/App.tsx': 'phone', 'web/src/App.jsx': 'web' };
  const source = { files, revision: { revisionId: 'r' } };
  const stored = new Map(Object.entries(files).map(([path, text]) => ['jenzi-a/' + path, Buffer.from(text)]));
  stored.set('jenzi-a/jenzi-source.json', Buffer.from(JSON.stringify({ appId: 'a', revision: 'r' })));
  const github = { files: stored, commitSha: 'commit', unexpected: [], writeRoutes: () => ['PATCH /git/refs/heads/main'] };
  const proof = () => verifySourcePush('a', source, github, { pushed: true, commitSha: 'commit' });
  proof();
  stored.set('jenzi-a/core/counter.ts', Buffer.from('stale'));
  assert.throws(proof);
  stored.set('jenzi-a/core/counter.ts', Buffer.from('shared'));
  stored.delete('jenzi-a/mobile/src/App.tsx');
  assert.throws(proof);
});

test('only the three one-line scaffold READMEs may live under app test paths', () => {
  const scaffold = Object.fromEntries(['unit', 'integration', 'e2e'].map(kind =>
    ['__tests__/' + kind + '/README.md', 'Place ' + kind + ' tests here.\n']));
  checkNoGeneratedTests({ ...scaffold, 'web/src/App.jsx': 'export default function App(){}' });
  for (const path of ['__tests__/e2e/test.js', '__tests__/other/README.md', 'mobile/__tests__/unit/README.md',
    'core/counter.spec.ts', 'web/src/button.test.jsx', 'mobile/tests/bar.ts', 'tests/test-bar.mjs']) {
    assert.throws(() => checkNoGeneratedTests({ ...scaffold, [path]: 'unexpected' }));
  }
  assert.throws(() => checkNoGeneratedTests({ ...scaffold, '__tests__/unit/README.md': 'one\ntwo' }));
});

test('the sandbox reviews real mockups and checks restore, ZIP, fake providers and the rendered pre-dispatch failure',
  { timeout: 180_000 }, async t => {
    const { actionFixture } = await import('../../apps/shell/e2e/action-fixture.mjs');
    const { useFixturePorts } = await import('../../apps/shell/e2e/sandbox-shell.mjs');
    const { ownerActions } = await import('./test-app-actions.mjs');
    const { reviewScreens } = await import('./test-app-capture.mjs');
    const { openTrace } = await import('./trace.mjs');
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = await mkdtemp(join(tmpdir(), 'jenzi-review-check-'));
    const before = { ...process.env };
    for (const key of Object.keys(process.env)) {
      if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete process.env[key];
    }
    const path = join(root, 'trace.sqlite');
    const scenario = 'test-app-selftest';
    Object.assign(process.env, { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario });
    useFixturePorts(t, '5840-5849');
    const owner = ownerActions();
    await assert.rejects(owner.options.shippingTransport.http.send({ request: { url: 'https://example.invalid/user' } }));
    const fixture = await actionFixture(t, { sandbox: true, selectFixtureModel: true,
      shellOptions: owner.options, scratchRoot: root });
    const trace = openTrace(path, scenario);
    t.after(async () => {
      trace.close();
      for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
      await rm(root, { recursive: true, force: true });
    });
    const { call, url } = fixture;
    const app = await call('apps.create', { name: 'Test App', platform: 'react' });
    const { id } = app;
    const { id: boardId } = await call('design.board.create', { id, title: 'Orchard plan' });
    for (const [title, frame, color, x] of [['Orchard', 'desktop', '#228855', 0], ['Harvest', 'phone', '#ff3300', 1350]]) {
      await call('design.screen.add', { id, boardId, title, frame, x, y: 0,
        html: '<style>html,body{background:' + color + '}</style><h1>' + title + '</h1><button>Add apple</button>' });
    }
    const page = await fixture.page('/workspace?app=' + id + '&tab=code');
    const read = () => call('workspace.read_source', { id });
    const open = () => call('design.board.open', { id, boardId });
    // Harvest begins outside the visible canvas. Review must fit both screens without moving them.
    const positions = board => board.screens.map(({ id, x, y }) => [id, x, y]);
    const initial = await open();
    assert.equal(initial.screens.find(screen => screen.title === 'Harvest').x, 1350);
    const captures = await reviewScreens(page, url, id, initial);
    assert.deepEqual(positions(await open()), positions(initial));
    const source = await read();
    const key = acknowledgeMockups({ app, source, board: await open(), captures });
    await page.goto(url + '/workspace?app=' + id + '&tab=code');
    checkReview(key, { app, source: await read(), board: await open(), captures });
    await call('workspace.write_files', { id, revision: source.revision, files: {
      'core/counter.ts': 'export function nextApple({n}: {n: number}) { return n + 1; }',
      'web/src/App.jsx': 'import React from "react"; import {nextApple} from "../../core/counter"; export default function App() {return <h1>Orchard {nextApple({n:0})}</h1>}',
    } });
    await call('apps.add_face', { id, face: 'mobile' });
    const receipts = [];
    for await (const pair of owner.receipts({ ...fixture, page, trace }, id, boardId, await read())) receipts.push(pair);
    assert.deepEqual(receipts.map(([step]) => step), [9, 10, 11, 12, 13]);
    assert.match(receipts.at(-1)[1], /Choose an existing folder on this computer/);
    assert.deepEqual(await fixture.log(), [], 'The expected failure must not launch an engine');
  });
