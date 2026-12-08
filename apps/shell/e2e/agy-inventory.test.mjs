import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('opening and rescanning the engine picker does not launch agy before setup approval', { timeout: 60_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { call, page, isolated } = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await page();
  const picker = tab.getByRole('button', { name: 'Choose AI runtime' });
  await picker.click();
  const agy = tab.getByRole('radio', { name: /^(agy|Antigravity) ·/i });
  await agy.waitFor({ state: 'visible' });
  assert.deepEqual(await isolated.agyCalls(), [], 'Opening the picker launched agy before owner approval');
  assert.match(await agy.getAttribute('aria-label'), /needs setup/i);

  const rescanned = tab.waitForResponse(response => {
    const request = response.request();
    return request.method() === 'POST' && new URL(request.url()).pathname === '/api/tools/call'
      && request.postDataJSON()?.tool === 'agent.inventory' && request.postDataJSON()?.input?.rescan === true;
  });
  await tab.getByRole('button', { name: 'Rescan PATH' }).click();
  assert.equal((await rescanned).status(), 200);
  await (await rescanned).finished();
  assert.deepEqual(await isolated.agyCalls(), [], 'Rescanning launched agy before owner approval');

  await agy.click();
  await tab.getByPlaceholder('Message Jenzi…').fill('List my Jenzi apps');
  await tab.getByRole('button', { name: 'Send', exact: true }).click();
  const card = tab.getByTestId('agy-setup-approval');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await card.waitFor({ state: 'hidden' });
  assert.deepEqual(await isolated.agyCalls(), [], 'Canceling setup launched agy');

  const { token } = await call('agent.agy_setup_offer', {});
  assert.ok(token);
  await call('agent.agy_setup_answer', { token, decision: 'approve' });
  const inventory = await call('agent.inventory', { rescan: true });
  assert.equal(inventory.find(agent => agent.id === 'antigravity')?.available, true);
  const calls = await isolated.agyCalls();
  assert.ok(calls.some(args => args[0] === '--version'), JSON.stringify(calls));
  assert.ok(calls.some(args => args[0] === 'models'), JSON.stringify(calls));
});
