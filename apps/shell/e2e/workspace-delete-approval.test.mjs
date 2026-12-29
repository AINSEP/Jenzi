import assert from 'node:assert/strict';
import { test } from 'node:test';
import { META_TOOLS } from '@jini-ai/mcp';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { parseEvents } from './shell-tools.mjs';
import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';

const toolId = 'workspace.delete_files';
const timeout = { timeout: 135_000 };

test('approved deletion removes unused files from both faces of a fresh Both app', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Fresh Both cleanup', platform: 'linked' });
  const read = () => fx.call('workspace.read_source', { id });
  const paths = ['web/src/designs/unused.ts', 'mobile/src/designs/unused.ts'];
  await fx.call('workspace.write_files', { id, revision: (await read()).revision,
    files: Object.fromEntries(paths.map(path => [path, 'export {};'])) });
  const before = await read();
  for (const path of paths) assert.equal(before.files[path], 'export {};');

  const { approvals, results: [result] } = await fx.turn([{ toolId, input: { paths } }], id, {
    onApproval: ({ html }) => {
      for (const path of paths) assert.ok(html.includes(path), path);
      return 'approve';
    },
  });
  assert.equal(approvals, 1);
  assert.deepEqual(toolOutput(result, toolId).deleted, paths);
  assert.deepEqual((await read()).files,
    Object.fromEntries(Object.entries(before.files).filter(([path]) => !paths.includes(path))));
});

async function deletion(t, count, { createdThisTurn = false } = {}) {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Reviewed cleanup', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  const paths = Array.from({ length: count }, (_, i) => 'web/src/designs/old-' + String(i).padStart(2, '0') + '.css');
  const includesConfig = count > 10;
  if (includesConfig) paths[0] = 'web/src/designs/old-00.config.js';
  const files = Object.fromEntries(paths.map((path, i) =>
    [path, path.endsWith('.js') ? 'export default {};' : '.old' + i + ' { color: teal; }']));
  await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    'web/src/main.jsx': 'export {};', 'core/hooks.ts': 'export {};', ...(createdThisTurn ? {} : files),
  } });
  const before = await read();
  for (const path of paths) assert.equal(before.files[path], createdThisTurn ? undefined : files[path]);
  const route = '/workspace?app=' + id + '&tab=code';
  const tab = await browserTab(fx, route);
  const sibling = await fx.sibling(tab, route);
  const card = approvalCard(tab);
  const siblingCard = sibling.locator('[data-card-id]');
  const steps = [
    ...(createdThisTurn ? [{ toolId: 'workspace.write_files', input: { files: paths.map(path => ({ path, content: files[path] })) } }] : []),
    { toolId, input: { paths } },
  ];
  async function begin() {
    const turn = fx.send(tab, steps, 'Delete the old designs. Yes, remove all ' + count + ' files.');
    await Promise.race([card.getByText(paths.at(-1), { exact: true }).waitFor({ timeout: 20_000 }),
      turn.then(() => assert.fail('The delete request completed before showing the owner its paths'))]);
    assert.equal(await card.count(), 1);
    assert.ok(await card.evaluate(node => {
      const sample = document.createElement('span');
      sample.style.color = 'var(--danger)';
      node.append(sample);
      const danger = getComputedStyle(sample).color;
      sample.remove();
      const border = getComputedStyle(node);
      return border.borderInlineStartColor === danger && Number.parseFloat(border.borderInlineStartWidth) >= 3;
    }), 'Deletion approval must carry the theme’s dangerous border');
    for (const path of paths) assert.equal(await card.getByText(path, { exact: true }).count(), 1);
    await siblingCard.getByText(paths.at(-1), { exact: true }).waitFor({ timeout: 12_000 });
    assert.equal(await siblingCard.count(), 1);
    for (const path of paths) assert.equal(await siblingCard.getByText(path, { exact: true }).count(), 1);
    const danger = card.getByText(/^Danger:/);
    if (createdThisTurn) {
      assert.equal(await danger.count(), 0);
      assert.deepEqual((await read()).files, { ...before.files, ...files });
    } else {
      assert.equal(await danger.count(), 1);
      assert.match(await danger.innerText(), /did not create this turn/);
      if (includesConfig) {
        assert.match(await danger.innerText(), /more than 10 files/);
        assert.match(await danger.innerText(), /config, package, or lock files/);
      }
      else assert.doesNotMatch(await danger.innerText(), /more than 10 files/);
      assert.deepEqual(await read(), before, 'The assistant deleted files before approval');
    }
    return { turn };
  }
  async function decide(name) {
    const { turn } = await begin();
    const answer = tab.waitForRequest(request => request.method() === 'POST' && request.url() === fx.url + '/api/tools/call'
      && request.postDataJSON().tool === 'workspace.confirmation_answer');
    await answerApproval(tab, name);
    await assertBrowserRequest(await answer);
    const { results, events } = await turn;
    const offers = events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html);
    assert.equal(offers.length, 1, 'The batch must use one review');
    await card.waitFor({ state: 'detached' });
    await siblingCard.waitFor({ state: 'detached', timeout: 12_000 });
    return results.at(-1);
  }
  return { fx, read, before, paths, tab, sibling, card, siblingCard, begin, decide };
}

for (const count of [7, 20]) {
  test('browser deletion of ' + count + ' source files requires one scoped approval even after a typed yes', timeout, async t => {
    const { read, before, paths, decide } = await deletion(t, count);
    const refusal = await decide('Deny');
    assert.match(JSON.stringify(refusal), /denied|declined/i);
    assert.deepEqual(await read(), before);
    const approved = toolOutput(await decide('Allow once'), toolId);
    assert.deepEqual([...approved.deleted].sort(), paths);
    assert.match(approved.danger, /^Danger: .*did not create this turn/);
    if (count > 10) {
      assert.match(approved.danger, /more than 10 files/);
      assert.match(approved.danger, /config, package, or lock files/);
    }
    const after = await read();
    assert.equal(after.revision.generation, before.revision.generation + 1);
    assert.deepEqual(after.files, Object.fromEntries(Object.entries(before.files).filter(([path]) => !paths.includes(path))));
  });
}

test('an unanswered delete card expires with a usable reason, never a fabricated denial or opaque incident', timeout, async t => {
  const { read, before, card, siblingCard, begin } = await deletion(t, 7);
  const expired = new AbortController();
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => ms === 90_000 ? expired.signal : original(ms));
  const { turn } = await begin();
  expired.abort(new DOMException('Approval timed out', 'TimeoutError'));
  const { results } = await turn;
  await card.waitFor({ state: 'detached' });
  await siblingCard.waitFor({ state: 'detached', timeout: 12_000 });
  assert.deepEqual(await read(), before);
  const response = JSON.stringify(results[0]);
  assert.doesNotMatch(response, /denied|declined|ERR-[0-9A-F]{4}|could not finish|confirmation failed/i);
  assert.match(response, /expired|timed out|unanswered/i);
});

test('a small batch of disposable files the assistant created in this turn still needs approval without a danger line', timeout, async t => {
  const { read, before, paths, decide } = await deletion(t, 2, { createdThisTurn: true });
  const approved = toolOutput(await decide('Allow once'), toolId);
  assert.deepEqual([...approved.deleted].sort(), paths);
  assert.equal(approved.danger, undefined);
  assert.deepEqual((await read()).files, before.files);
});

test('a reloaded sibling window can approve deletion after the initiating window closes', timeout, async t => {
  const { fx, read, before, paths, tab, sibling, siblingCard, begin } = await deletion(t, 7);
  const requestFor = tool => request => request.method() === 'POST'
    && request.url() === fx.url + '/api/tools/call' && request.postDataJSON()?.tool === tool;
  const starting = tab.waitForRequest(requestFor('agent.reply.start'), { timeout: 20_000 });
  const [{ turn }, start] = await Promise.all([begin(), starting]);
  void turn.catch(() => {});
  const { id, threadId, replyId, windowId } = start.postDataJSON().input;
  const { runId } = await fx.call('agent.reply.status', { id, threadId, replyId });
  await tab.close();
  await sibling.reload();
  await siblingCard.getByText(paths.at(-1), { exact: true }).waitFor({ timeout: 12_000 });
  assert.deepEqual(await read(), before);
  const received = sibling.waitForResponse(response => requestFor('workspace.confirmation_answer')(response.request()));
  const [response] = await Promise.all([received, answerApproval(sibling, 'Allow once', siblingCard)]);
  assert.equal(response.status(), 200);
  await assertBrowserRequest(response.request());
  const answeringWindow = response.request().postDataJSON().input.windowId;
  assert.ok(answeringWindow && answeringWindow !== windowId);
  await siblingCard.waitFor({ state: 'detached', timeout: 12_000 });

  const follow = await fx.request('agent.reply.follow', { id, threadId, runId, after: 0, live: true, windowId: answeringWindow },
    'text/event-stream', AbortSignal.timeout(25_000));
  assert.equal(follow.status, 200);
  const frames = parseEvents(await follow.text());
  assert.equal(frames.find(frame => frame.kind === 'end')?.data.status, 'succeeded', JSON.stringify(frames.slice(-5)));
  const after = await read();
  assert.equal(after.revision.generation, before.revision.generation + 1);
  assert.deepEqual(after.files, Object.fromEntries(Object.entries(before.files).filter(([path]) => !paths.includes(path))));
});

test('retrying a failed delete starts a fresh turn and asks for approval again', timeout, async t => {
  const path = 'web/src/old.css';
  let attempts = 0;
  const fx = await actionFixture(t, { sandbox: true, shellOptions: {
    providerAdapters: {
      async anthropic({ onEvent }, { executeTool }) {
        const call = { id: 'delete-' + ++attempts, name: META_TOOLS.execute, input: { toolId, input: { paths: [path] } } };
        onEvent({ type: 'tool_use', ...call });
        const result = await executeTool(call);
        const content = JSON.stringify(result.content);
        assert.equal(result.isError, true);
        assert.match(content, /did not confirm|denied|declined/i);
        onEvent({ type: 'tool_result', toolUseId: call.id, content, isError: true });
        onEvent({ type: 'text_delta', delta: 'The fixture received the decision.' });
        return { stopReason: 'end_turn', toolTurns: 1 };
      },
    },
  } });
  const { id } = await fx.call('apps.create', { name: 'Retry approval fixture', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    'web/src/main.jsx': 'export {};', [path]: '.old { color: teal; }',
  } });
  const before = await read();
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const headers = { ...fx.sessionHeaders(), origin: fx.url, 'content-type': 'application/json' };
  const credential = await fetch(fx.url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-retry' }) });
  assert.equal(credential.status, 200);
  const url = fx.url + '/api/ai-providers/settings';
  const previous = await (await fetch(url, { headers })).json();
  const next = { ...previous, mode: 'byok', byok: { ...provider, model: 'fixture-retry', apiKey: '' } };
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ next, previous }) })).status, 200);

  const tab = await browserTab(fx, '/workspace?app=' + id);
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const composer = dock.locator('textarea.jini-composer-input');
  const card = approvalCard(tab);
  const completed = dock.getByText('The fixture received the decision.', { exact: true });
  await composer.fill('Delete the old stylesheet.');
  await dock.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 15_000 });
  await card.getByText(path, { exact: true }).waitFor({ timeout: 20_000 });
  const firstCard = await card.getAttribute('data-card-id');
  assert.ok(firstCard);
  await answerApproval(tab, 'Deny');
  await completed.first().waitFor();
  assert.deepEqual(await read(), before);

  const group = tab.locator('.jini-tool-group[data-failed="true"]').first();
  if (await group.count()) await group.getByRole('button', { expanded: false }).click();
  await composer.fill('An unrelated draft');
  const started = tab.waitForRequest(request => request.method() === 'POST'
    && request.url() === fx.url + '/api/tools/call' && request.postDataJSON()?.tool === 'agent.reply.start', { timeout: 15_000 });
  void started.catch(() => {});
  await dock.getByRole('button', { name: 'Retry', exact: true }).click({ timeout: 8_000 });
  const { input } = (await started).postDataJSON();
  assert.match(input.message, /Retry.*workspace\.delete_files/s);
  assert.equal(input.id, id);
  assert.equal(input.retryReplyId, undefined);
  await card.getByText(path, { exact: true }).waitFor({ timeout: 20_000 });
  assert.notEqual(await card.getAttribute('data-card-id'), firstCard);
  assert.deepEqual(await read(), before, 'Retry must wait for approval before deleting any file');
  assert.equal(await composer.inputValue(), 'An unrelated draft');
  await answerApproval(tab, 'Deny');
  await completed.nth(1).waitFor();
  assert.equal(attempts, 2);
  assert.deepEqual(await read(), before);
});

test('a new Web and Expo app deletes its unused starter design files in one approved batch', timeout, async t => {
  const unused = ['web/src/designs/base.css', 'web/src/designs/console.css', 'web/src/designs/designs.ts',
    'web/src/designs/ledger.css', 'web/src/designs/pinboard.css', 'web/src/ui/icons.tsx', 'web/src/ui/shadcn.tsx'];
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  // One creation turn, as the lobby chat does it: create the app, replace the sample screen, then clean up.
  const { results: [created, , removed], approvals } = await fx.turn([
    { toolId: 'apps.create', input: { name: 'Fresh pair', platform: 'linked' } },
    { toolId: 'workspace.write_files', input: { files: [
      { path: 'web/src/App.tsx', content: 'export function App() { return <h1>Orchard</h1>; }\n' },
      { path: 'web/src/main.tsx', content: "import { createRoot } from 'react-dom/client';\nimport { App } from './App.tsx';\n"
        + "createRoot(document.getElementById('root')!).render(<App />);\n" },
    ] } },
    { toolId, input: { paths: unused } },
  ], undefined, { onApproval: () => 'approve' });
  assert.equal(approvals, 1, 'The batch must use one review');
  assert.deepEqual([...toolOutput(removed, toolId).deleted].sort(), unused);
  const { files } = await fx.call('workspace.read_source', { id: toolOutput(created, 'apps.create').id });
  assert.deepEqual(unused.filter(path => Object.hasOwn(files, path)), []);
});
