import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

// Bug 8781: one long unbroken name must wrap, not push the last Trash column out of sight.
test('a Trash row with a very long one-word name keeps every column in view', { timeout: 90_000 }, async t => {
  const fx = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, selectFixtureModel: true });
  const keep = await fx.call('apps.create', { name: 'Keep', platform: 'react' });
  const spare = await fx.call('apps.create', { name: 'Supercalifragilistic'.repeat(4), platform: 'react' });
  await fx.turn([{ toolId: 'apps.trash', input: { id: spare.id } }], keep.id, { onApproval: () => 'approve' });
  const tab = await fx.page('/trash');
  if (!await tab.getByRole('complementary', { name: 'Assistant' }).isVisible()) {
    await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  }
  const table = tab.locator('.jenzi-trash .table-scroll');
  await table.getByText(/Supercalifragilistic/).first().waitFor();
  for (const width of [1440, 1280, 390]) {
    await tab.setViewportSize({ width, height: 900 });
    const hidden = await table.evaluate(node => node.scrollWidth - node.clientWidth);
    assert.ok(hidden <= 0, `${hidden}px of the Trash table is out of view at ${width}px wide`);
  }
});
