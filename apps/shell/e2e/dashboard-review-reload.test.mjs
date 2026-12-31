import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';

const posted = tool => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call')
  && request.postDataJSON()?.tool === tool;

test('a pending Dashboard review returns to its initiating chat after reload', { timeout: 150_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true, executionReadyTimeoutMs: 85_000 });
  const { id } = await fx.call('apps.create', { name: 'Spare project', platform: 'react' });
  const page = await fx.page('/chat', { timeout: 85_000 });
  const target = randomUUID();
  const steps = [{ toolId: 'apps.trash', input: { id }, target }];
  const composer = page.locator('textarea.jini-composer-input');
  await composer.fill('Move the spare project to Trash.\n\nFixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url'));
  const started = page.waitForResponse(response => posted('agent.reply.start')(response.request()));
  await composer.press('Enter');
  const receipt = await started;
  assert.equal(receipt.status(), 202);
  const { threadId, replyId } = receipt.request().postDataJSON().input;
  const run = { threadId, ...(await fx.call('agent.reply.status', { threadId, replyId })) };
  try {
    const card = approvalCard(page);
    await card.waitFor();
    await page.reload();
    await page.locator('[data-run-status="running"]').last().waitFor({ timeout: 15_000 });
    await card.waitFor({ timeout: 12_000 });
    await answerApproval(page, 'Deny');
    await card.waitFor({ state: 'detached' });
    await page.locator('[data-run-status="succeeded"]').last().waitFor();
    assert.equal((await fx.call('agent.reply.status', run)).status, 'succeeded');
    const records = (await fx.log()).filter(row => row.target === target);
    assert.equal(records.length, 1);
    assert.match(JSON.stringify(records[0].result), /denied|declined/i);
    assert.ok((await fx.call('apps.list', {})).some(row => row.id === id));
  } finally {
    await fx.call('agent.reply.stop', run);
  }
});
