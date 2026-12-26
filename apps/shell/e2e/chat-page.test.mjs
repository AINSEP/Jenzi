import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';

const timeout = { timeout: 120_000 };

async function openDockSettings(tab, dock) {
  await dock.getByRole('button', { name: 'Settings', exact: true }).click();
  const menu = tab.getByRole('menu', { name: 'Settings', exact: true });
  await menu.waitFor();
  return menu;
}
const openHistory = async (tab, surface) => {
  await surface.getByRole('button', { name: 'Chats', exact: true }).click();
  await tab.getByTestId('conversation-menu').waitFor();
};
const active = tab => tab.getByTestId('admin-chat-driver-root').getAttribute('data-conversation-id');
const posted = tool => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call')
  && request.postDataJSON()?.tool === tool;
async function seed(call, appId, title, content) {
  const { id } = await call('chat.create', { appId });
  await call('chat.save', { appId, id, message: { id: randomUUID(), role: 'user', content } });
  await call('chat.rename', { appId, id, title });
  return { appId, id };
}

test('/chat sends a scripted turn, restores it from history and hands it back to the Dashboard dock', timeout, async t => {
  const { call, page, send, url } = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const app = await call('apps.create', { platform: 'react', name: 'Chat fixture' });
  const tab = await page('/');
  await tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('link', { name: 'Chat', exact: true }).click();
  await tab.waitForURL(url + '/chat');
  const chat = tab.getByRole('region', { name: 'Chat', exact: true });
  await chat.locator('textarea.jini-composer-input').waitFor();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  assert.equal(await dock.count(), 0);
  assert.match(await chat.locator('textarea.jini-composer-input').getAttribute('placeholder'),
    /^(Make me a grocery|Build a habit|Make a simple web page|What apps)/, 'the lobby suggests starting an app');
  const question = 'Which apps can I open today?';
  const { results } = await send(tab, [{ toolId: 'apps.list', input: {}, read: true }], question);
  const apps = toolOutput(results[0], 'apps.list');
  assert.ok(apps.some(row => row.id === app.id && row.name === app.name));
  proveTool(t, 'apps.list', 'lobby');
  const answer = 'Fixture engine replied.';
  await chat.getByText(answer, { exact: true }).waitFor();
  const id = await active(tab);
  assert.ok(id);
  const messages = await call('chat.messages', { id });
  assert.ok(messages.some(row => row.role === 'user' && row.content.includes(question)));
  assert.ok(messages.some(row => row.role === 'assistant' && row.content.includes(answer)));
  assert.deepEqual(await call('chat.messages', { id, appId: app.id }), []);

  const older = await seed(call, undefined, 'Another thread', 'Independent transcript');
  await tab.reload();
  await chat.getByText(answer, { exact: true }).waitFor();
  assert.equal(await active(tab), id);
  await openHistory(tab, chat);
  await tab.getByTestId('conversation-select-' + older.id).click();
  await chat.getByText('Independent transcript', { exact: true }).waitFor();
  assert.equal(await active(tab), older.id);
  assert.equal(await chat.getByText(answer, { exact: true }).count(), 0);
  await openHistory(tab, chat);
  await tab.getByTestId('conversation-select-' + id).click();
  await chat.getByText(answer, { exact: true }).waitFor();
  await chat.getByRole('button', { name: 'Back to side panel', exact: true }).click();
  await tab.waitForURL(url + '/');
  await dock.getByText(answer, { exact: true }).waitFor();
  assert.equal(await active(tab), id);
  assert.equal(await chat.count(), 0);
});

test('an app created before a failed main reply links to the original conversation and its Retry only', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const tab = await fx.page('/chat');
  const chat = tab.getByRole('region', { name: 'Chat', exact: true });
  const target = randomUUID();
  const step = { toolId: 'apps.create', input: { name: 'Creation recovery', platform: 'react' }, target };
  const prompt = 'Create a garden planner. Fixture fail after tools. Fixture tool calls ' +
    Buffer.from(JSON.stringify([step])).toString('base64url');
  const starts = [];
  tab.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/tools/call') &&
        request.postDataJSON()?.tool === 'agent.reply.start') starts.push(request.postDataJSON().input);
  });
  await chat.locator('textarea.jini-composer-input').fill(prompt);
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await chat.locator('[data-run-status="failed"]').last().waitFor({ timeout: 30_000 });
  assert.equal(starts.length, 1);
  const { threadId, replyId } = starts[0];
  assert.equal(starts[0].id, undefined);
  const { id } = toolOutput((await fx.log()).find(row => row.target === target)?.result, step.toolId);
  const unrelated = await seed(fx.call, undefined, 'Other conversation', 'Private dashboard planning');
  await tab.goto(fx.url + '/workspace?app=' + id + '&tab=code');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  // An open app suggests changing it. The box first shows the general hint, so wait for the suggestion.
  await dock.getByPlaceholder(/^(Change the main color|Add a search box|Add a settings screen|Make it look good)/)
    .waitFor({ timeout: 10_000 });
  const menu = await openDockSettings(tab, dock);
  const link = menu.getByRole('menuitem', { name: 'Open creation chat', exact: true });
  await link.waitFor({ timeout: 10_000 });
  assert.equal(await dock.getByText('Private dashboard planning').count(), 0);
  const appChats = await fx.call('chat.list', { appId: id });
  assert.ok(!appChats.some(row => row.id === unrelated.id || row.id === threadId));
  await link.click();
  await tab.getByTestId('admin-chat-driver-root').and(tab.locator('[data-conversation-id="' + threadId + '"]')).waitFor();
  await tab.locator('[data-message-id="' + replyId + '"][data-run-status="failed"]').last().waitFor({ timeout: 10_000 });
  await tab.getByText(prompt, { exact: true }).first().waitFor();
  await tab.getByRole('button', { name: 'Retry', exact: true, disabled: false }).waitFor();
  assert.equal(starts.length, 1, 'Opening the failed reply must not repeat creation');
  assert.equal((await fx.call('apps.list', {})).length, 1);
});

test('Retry continues saved creation progress in the original app even if the engine repeats apps.create', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const target = randomUUID();
  const steps = [
    { toolId: 'apps.create', input: { name: 'Pantry', platform: 'react' }, target },
    { toolId: 'workspace.read', input: { includeRevision: true }, read: true, target },
  ];
  // Both launches try the same delegated calls, even when the second launch is
  // instructed to resume. Only the first engine dies with a partial answer.
  const path = join(fx.scratch, 'bin', 'claude');
  const source = await readFile(path, 'utf8');
  const marker = "if (prompt.includes('Fixture fail after tools.')) process.exit(9);";
  assert.ok(source.includes(marker));
  const partial = 'Finished inventory scaffolding. Next add expiry dates.';
  await writeFile(path, source.replace('let repairSteps;', 'let repairSteps = ' + JSON.stringify(steps) + ';')
    .replace(marker, `
      if (readFileSync(launchLog, 'utf8').split('\\n').filter(line => line && JSON.parse(line).args).length === 1) {
        emit({ type: 'assistant', session_id: session, message: {
          id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
          content: [{ type: 'text', text: ${JSON.stringify(partial)} }],
        } });
        await new Promise(resolve => process.stdout.write('', resolve));
        process.exit(9);
      }`));
  const tab = await fx.page('/chat');
  const chat = tab.getByRole('region', { name: 'Chat', exact: true });
  await chat.locator('textarea.jini-composer-input').fill('Create a new Pantry app for my groceries.');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await chat.locator('[data-run-status="failed"]').last().waitFor({ timeout: 30_000 });
  const thread = { id: await active(tab) };
  const saved = (await fx.call('chat.messages', thread)).find(row => row.runStatus === 'failed');
  assert.ok(saved.content.includes(partial));
  const [original] = await fx.call('apps.list', {});
  assert.ok(JSON.stringify(saved.events).includes(original.id), 'Creation tool result must be stored with the reply');
  await mkdir(join(fx.profile, original.id, 'files', 'web/src'), { recursive: true });
  await writeFile(join(fx.profile, original.id, 'files', 'web/src/later.js'), 'export const fromLaterEdit = true;\n');
  const current = await fx.call('workspace.read_source', { id: original.id });
  await tab.reload();
  await chat.getByRole('button', { name: 'Retry', exact: true }).click();
  await chat.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 30_000 });
  assert.deepEqual((await fx.call('apps.list', {})).map(row => row.id), [original.id]);
  const log = await fx.log();
  const retry = log.filter(row => row.args).at(-1);
  const context = [retry.prompt, ...retry.args].join('\n');
  assert.ok(context.includes(partial) && context.includes(original.id), 'Restore the partial and saved app result');
  const calls = log.filter(row => row.target === target);
  assert.deepEqual(calls.map(row => row.toolId), [...steps, ...steps].map(step => step.toolId));
  const read = toolOutput(calls.at(-1).result, 'workspace.read');
  assert.equal(read.id, original.id);
  assert.equal(read.revision.revisionId, current.revision.revisionId);
  assert.ok(read.files.includes('web/src/later.js'));
  assert.deepEqual(await fx.call('workspace.read_source', { id: original.id }), current);
});

test('an ordinary app chat resolves an absent creation link on reload without unknown chat actions', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const app = await fx.call('apps.create', { name: 'Existing app', platform: 'vue' });
  const tab = await fx.page('/workspace?app=' + app.id + '&tab=code');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.locator('textarea.jini-composer-input').waitFor();
  const [response] = await Promise.all([
    tab.waitForResponse(res => posted('chat.creation')(res.request()), { timeout: 12_000 }),
    tab.reload(),
  ]);
  assert.equal(response.request().postDataJSON().input.appId, app.id);
  assert.equal(response.status(), 200);
  assert.equal(await response.json(), null);
  await dock.locator('textarea.jini-composer-input').waitFor();
  const menu = await openDockSettings(tab, dock);
  assert.equal(await menu.getByRole('menuitem', { name: 'Open creation chat', exact: true }).count(), 0);
  await tab.keyboard.press('Escape');
});

test('a hot client recognizes an older chat server once and keeps normal chats available', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const names = ['Old server A', 'Old server B'];
  for (const name of names) await fx.call('apps.create', { name, platform: 'react' });
  const tab = await fx.page('/');
  const lookups = [];
  await tab.route('**/api/tools/call', route => {
    if (!posted('chat.creation')(route.request())) return route.fallback();
    lookups.push(route.request().postDataJSON().input.appId);
    return route.fulfill({ status: 400, json: { error: 'Unknown chat action.' } });
  });
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  for (const name of names) {
    await tab.getByRole('link', { name: new RegExp(name) }).click();
    await tab.waitForURL(url => url.pathname === '/workspace');
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await dock.getByText(/restart Jenzi/i).first().waitFor({ timeout: 8_000 });
    // The composer is held briefly while the dock looks for this app's newest chat.
    await dock.locator('textarea.jini-composer-input:enabled:not([readonly])').waitFor({ timeout: 8_000 });
    const menu = await openDockSettings(tab, dock);
    assert.equal(await menu.getByRole('menuitem', { name: 'Open creation chat', exact: true }).count(), 0);
    await tab.keyboard.press('Escape');
    await tab.goBack();
    await tab.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  }
  assert.equal(lookups.length, 1, 'The first definitive unknown-action response applies to this shell session');
});

test('a 332 KB log stays editable with actionable size advice and creates no empty assistant message', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const app = await fx.call('apps.create', { name: 'Large paste', platform: 'react' });
  const tab = await fx.page('/workspace?app=' + app.id + '&tab=code');
  await fx.send(tab, [], 'Open an ordinary conversation.');
  const thread = { id: await active(tab), appId: app.id };
  const before = await fx.call('chat.messages', thread);
  assert.ok(before.some(row => row.runStatus === 'succeeded'));
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const composer = dock.locator('textarea.jini-composer-input');
  const starts = [];
  tab.on('request', request => { if (posted('agent.reply.start')(request)) starts.push(request); });
  const text = 'Summarize this log.\n' + 'Error connecting to the fixture.\n'.repeat(11_000);
  const log = text.slice(0, 332_607);
  await composer.fill(log, { timeout: 15_000 });
  await composer.press('Enter');
  await dock.getByRole('alert').filter({ hasText: /attach.*file/i }).first().waitFor({ timeout: 6_000 });
  assert.match(await dock.innerText(), /64,?000 characters|64 ?k/i);
  assert.ok(await composer.inputValue() === log, 'Keep the entire pasted log for editing');
  assert.equal(starts.length, 0);
  assert.deepEqual(await fx.call('chat.messages', thread), before);
  await fx.send(tab, [], 'I shortened the log.');
  assert.equal(starts.length, 1);
  const after = await fx.call('chat.messages', thread);
  assert.equal(after.length, before.length + 2);
  assert.ok(after.at(-1).content.includes('Fixture engine replied.'));
});

test('Dashboard renames and deletes only the selected app chat, even with identical titles', timeout, async t => {
  const { call, page, url, sessionHeaders } = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const first = await call('apps.create', { platform: 'react', name: 'Garden' });
  const other = await call('apps.create', { platform: 'react', name: 'Chores' });
  const title = 'Weekend';
  const target = await seed(call, first.id, title, 'Plan the garden');
  const controls = [await seed(call, other.id, title, 'Plan the chores'), await seed(call, undefined, title, 'Dashboard notes')];
  const before = await Promise.all(controls.map(row => call('chat.messages', row)));
  const tab = await page('/');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const history = async () => {
    await tab.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    if (!await dock.isVisible()) await tab.getByRole('button', { name: /Agent chat/ }).click();
    await openHistory(tab, dock);
    for (const row of controls) await tab.getByTestId('conversation-select-' + row.id).waitFor();
  };
  const mutation = tool => tab.waitForResponse(response => response.url().endsWith('/api/tools/call')
    && response.request().method() === 'POST' && response.request().postDataJSON()?.tool === tool);
  await history();
  const selected = tab.getByTestId('conversation-select-' + target.id);
  await selected.getByText('Garden · Weekend', { exact: true }).waitFor();
  await tab.getByTestId('conversation-rename-button-' + target.id).click();
  const editor = tab.getByTestId('conversation-rename-' + target.id);
  await editor.fill('Sunday');
  const [renamed] = await Promise.all([mutation('chat.rename'), editor.press('Enter')]);
  assert.equal(renamed.status(), 200);
  assert.deepEqual(renamed.request().postDataJSON().input, { ...target, title: 'Sunday' });
  await selected.getByText('Garden · Sunday', { exact: true }).waitFor();
  assert.equal((await call('chat.list', { appId: first.id })).find(row => row.id === target.id).title, 'Sunday');
  assert.equal((await call('chat.messages', target))[0].content, 'Plan the garden');
  await tab.reload();
  await history();
  await selected.getByText('Garden · Sunday', { exact: true }).waitFor();
  const outside = await fetch(url + '/api/tools/call', { method: 'POST',
    headers: { ...sessionHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'chat.delete', input: target }) });
  assert.equal(outside.status, 403, 'Only the Jenzi window may delete a chat for good');
  assert.equal((await call('chat.messages', target)).length, 1);
  await tab.getByTestId('conversation-actions-' + target.id).click();
  await tab.getByTestId('conversation-delete-' + target.id).click();
  const confirm = tab.getByRole('dialog').getByRole('button', { name: 'Delete conversation', exact: true });
  const [deleted] = await Promise.all([mutation('chat.delete'), confirm.click()]);
  assert.equal(deleted.status(), 200);
  assert.deepEqual(deleted.request().postDataJSON().input, target);
  await selected.waitFor({ state: 'detached' });
  assert.equal(tab.url(), url + '/');
  await tab.reload();
  await history();
  assert.equal(await selected.count(), 0);
  assert.deepEqual(await call('chat.messages', target), []);
  assert.ok(!(await call('chat.recent', {})).some(row => row.id === target.id));
  for (const [i, row] of controls.entries()) {
    assert.equal((await call('chat.list', { appId: row.appId })).find(item => item.id === row.id).title, title);
    assert.deepEqual(await call('chat.messages', row), before[i]);
  }
});

test('entering full-page chat leaves the running side-panel reply active with Stop on exit enabled', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  await fx.call('chat.behavior.set', { key: 'stopOnExit', value: true });
  const tab = await fx.page();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const gate = 'finish-after-navigation';
  const step = { toolId: 'apps.list', input: {}, read: true, waitForFixture: gate, target: randomUUID() };
  const prompt = 'List my apps. Fixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url');
  await dock.locator('textarea.jini-composer-input').fill(prompt);
  const start = tab.waitForResponse(response => posted('agent.reply.start')(response.request()));
  await dock.getByRole('button', { name: 'Send', exact: true }).click();
  const admission = await start;
  assert.equal(admission.status(), 202);
  const { runId } = await admission.json();
  const { threadId } = admission.request().postDataJSON().input;
  const followed = fx.request('agent.reply.follow', { threadId, runId }, 'text/event-stream', AbortSignal.timeout(20_000));
  await dock.getByRole('button', { name: 'Stop run', exact: true }).waitFor();
  await tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('link', { name: 'Chat', exact: true }).click();
  await dock.waitFor({ state: 'detached' });
  await tab.getByRole('region', { name: 'Chat', exact: true }).waitFor();
  await writeFile(join(fx.scratch, gate), '');
  const settled = await followed;
  assert.equal(settled.status, 200);
  await settled.text();
  assert.equal((await fx.call('agent.reply.status', { threadId, runId })).status, 'succeeded');
});

test('the first Enter in a newly opened Chat admits and finishes a scripted reply', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const tab = await fx.page('/chat');
  const composer = tab.getByRole('region', { name: 'Chat', exact: true }).locator('textarea.jini-composer-input');
  await composer.fill('Show my apps.');
  const [accepted] = await Promise.all([
    tab.waitForResponse(response => posted('agent.reply.start')(response.request()), { timeout: 15_000 }),
    composer.press('Enter'),
  ]);
  assert.equal(accepted.status(), 202);
  const { runId } = await accepted.json();
  const { threadId } = accepted.request().postDataJSON().input;
  const settled = await fx.request('agent.reply.follow', { threadId, runId }, 'text/event-stream', AbortSignal.timeout(20_000));
  assert.equal(settled.status, 200);
  await settled.text();
  assert.equal((await fx.call('agent.reply.status', { threadId, runId })).status, 'succeeded');
});

test('the terminal frame completes the chat follower even when its response stays open', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const tab = await fx.page('/chat');
  await tab.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      if (input !== '/api/tools/call' || typeof init?.body !== 'string' || !response.body
        || JSON.parse(init.body).tool !== 'agent.reply.follow') return response;
      const upstream = response.body.getReader();
      let release;
      return new Response(new ReadableStream({
        async pull(controller) {
          const chunk = await upstream.read();
          if (!chunk.done) controller.enqueue(chunk.value);
          else await new Promise(resolve => { release = resolve; });
        },
        async cancel() {
          window.followBodyCanceled = true;
          release?.();
          try { await upstream.cancel(); } finally { upstream.releaseLock(); }
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  const chat = tab.getByRole('region', { name: 'Chat', exact: true });
  const composer = chat.locator('textarea.jini-composer-input');
  await composer.fill('Show my apps.');
  await composer.press('Enter');
  await chat.locator('[data-run-status="succeeded"]').last().waitFor();
  await tab.waitForFunction(() => window.followBodyCanceled === true, null, { timeout: 5_000 });
});
