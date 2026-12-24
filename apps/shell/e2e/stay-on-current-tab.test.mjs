import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('Phone and Design inspection leave Code selected unless apps.open lands after the turn', { timeout: 100_000 }, async t => {
  const scratchRoot = join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { url, call, page, send } = await actionFixture(t, { scratchRoot, sandbox: true });
  const { id } = await call('apps.create', { name: 'Stay on Code', platform: 'expo' });
  const board = await call('design.board.create', { id, title: 'Board to inspect' });
  const code = '/workspace?app=' + id + '&tab=code';
  const other = await page(code);
  const codePanel = (tab) => tab.getByRole('tabpanel', { name: 'Code', exact: true });
  await codePanel(other).waitFor();

  const ownerCalls = [];
  async function openCode() {
    const tab = await page(code);
    tab.on('request', req => {
      if (req.method() !== 'POST' || !req.url().endsWith('/api/tools/call')) return;
      const { tool, input } = req.postDataJSON() ?? {};
      if (tool === 'workspace.phone_preview') ownerCalls.push(tool);
      if (tool === 'workspace.expo_download' && input.action !== 'status') ownerCalls.push(tool + ':' + input.action);
    });
    await codePanel(tab).waitFor();
    return tab;
  }
  const phone = { toolId: 'workspace.phone_qr', input: { action: 'show' } };
  const design = { toolId: 'design.board.open', input: { boardId: board.id }, read: true };
  const openPhone = { toolId: 'apps.open', input: { appId: id, tab: 'Phone' } };
  const frames = events => events.filter(({ kind, data }) => kind === 'window' && data.type !== 'confirmation').map(({ data }) => data.type);
  const observed = [];
  for (const [label, message, step] of [
    ['Phone show', 'Show phone preview details, but stay here.', phone],
    ['Design read', 'Read the Design board. Stay on this tab.', design],
    ['Legacy Design flag', 'Read the Design board for a chat-only summary.', { ...design, input: { ...design.input, navigate: true } }],
    ['Explicit landing while staying', 'Check the result, but do not switch tabs.', openPhone],
  ]) {
    const caller = await openCode();
    const { results: [result], events } = await send(caller, [step], message);
    const output = toolOutput(result, step.toolId);
    if (step.toolId === design.toolId) assert.equal(output.title, board.title);
    // Wait for the streamed turn and its final UI update before checking the rendered tab.
    await caller.getByRole('complementary', { name: 'Assistant' }).locator('[data-run-status="succeeded"]').last().waitFor();
    await caller.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const pathname = new URL(caller.url()).pathname;
    observed.push({ label, page: pathname, codeVisible: await codePanel(caller).isVisible(), frames: frames(events) });
    t.diagnostic(JSON.stringify(observed.at(-1)));
    await caller.context().close();
  }
  assert.deepEqual(observed, ['Phone show', 'Design read', 'Legacy Design flag', 'Explicit landing while staying']
    .map(label => ({ label, page: '/workspace', codeVisible: true, frames: [] })), 'Agent inspection or a disallowed landing moved the rendered Code tab');

  const caller = await openCode();
  const { results, events } = await send(caller, [phone, openPhone], 'Show the phone controls in Preview.');
  const destination = toolOutput(results[1], openPhone.toolId);
  assert.equal(toolOutput(results[0], phone.toolId).route, destination.route);
  assert.deepEqual(frames(events), ['app-link']);
  assert.deepEqual(ownerCalls, [], 'The agent requested a download or started phone sharing');
  await followAppLink(caller, events, url + code, destination.route);
  await caller.getByRole('tabpanel', { name: 'Preview' }).getByRole('region', { name: 'Real phone preview' }).waitFor();
  assert.equal(await caller.getByRole('tab', { name: 'Preview' }).getAttribute('aria-selected'), 'true');
  assert.equal(await codePanel(other).isVisible(), true, 'The other window moved away from Code');
  // The visible Phone preview starts a missing Expo download by itself; phone sharing still waits for the owner.
  assert.deepEqual(ownerCalls.filter(call => call !== 'workspace.expo_download:start'), [], 'Opening Preview started phone sharing or retried a download');
});
