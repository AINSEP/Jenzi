import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('antigravity is listed and selectable with no setup step, and a rescan finds it', { timeout: 60_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { call, page, isolated } = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await page();
  const picker = tab.getByRole('button', { name: 'Choose AI runtime' });
  await picker.click();
  const agy = tab.getByRole('radio', { name: /^(agy|Antigravity) ·/i });
  await agy.waitFor({ state: 'visible' });
  assert.doesNotMatch(await agy.getAttribute('aria-label'), /needs setup/i);
  assert.equal(await tab.getByTestId('agy-setup-approval').count(), 0);

  const inventory = await call('agent.inventory', { rescan: true });
  assert.equal(inventory.find(agent => agent.id === 'antigravity')?.available, true);
  const calls = await isolated.agyCalls();
  assert.ok(calls.some(args => args[0] === '--version'), JSON.stringify(calls));
  assert.ok(calls.some(args => args[0] === 'models'), JSON.stringify(calls));
});
