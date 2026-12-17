import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';

const timeout = { timeout: 120_000 };
const openHistory = async (tab, surface) => {
  await surface.getByRole('button', { name: 'Chats', exact: true }).click();
  await tab.getByTestId('conversation-menu').waitFor();
};
const active = tab => tab.getByTestId('admin-chat-driver-root').getAttribute('data-conversation-id');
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
  await chat.getByPlaceholder('Message Jenzi…').waitFor();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  assert.equal(await dock.count(), 0);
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
  await chat.getByPlaceholder('Message Jenzi…').fill(prompt);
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
  await dock.getByPlaceholder('Message Jenzi…').waitFor();
  const creation = { name: /creation (chat|conversation)|chat that created/i };
  const link = dock.getByRole('link', creation).or(dock.getByRole('button', creation));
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

test('Dashboard renames and deletes only the selected app chat, even with identical titles', timeout, async t => {
  const { call, page, url } = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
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
