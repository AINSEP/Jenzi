import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('Trash restores apps, boards and screens and gates an agent’s permanent deletion', { timeout: 120_000 }, async t => {
  const { page, call, send, url } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Trash fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Deleted board' });
  const screen = await call('design.screen.add', { id, boardId, title: 'Deleted screen', frame: 'phone', html: '<h1>Restore me</h1>' });
  const tab = await page('/trash');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.getByRole('link', { name: 'Dashboard' }).waitFor();
  assert.equal(await tab.getByRole('main').getByRole('heading', { level: 1 }).filter({ hasText: /^Trash/ }).count(), 1, 'The Trash route does not render the Trash screen');
  const toolbar = tab.getByRole('button', { name: /^(Refresh|Refreshing…)$/ }).locator('..');
  assert.equal(await toolbar.evaluate(element => getComputedStyle(element).display), 'flex',
    'Trash controls must use the Tovu toolbar style');
  const item = name => tab.getByRole('row', { name: new RegExp(name) });
  const restore = async name => {
    await item(name).getByRole('checkbox').check();
    await tab.getByRole('button', { name: 'Restore', exact: true }).click();
    await item(name).waitFor({ state: 'detached' });
  };
  const design = '/design?app=' + id + '&board=' + boardId;
  await tab.goto(url + design);
  await tab.getByRole('button', { name: 'Move screen to Trash' }).click();
  await tab.goto(url + '/trash');
  if (process.env.JENZI_TEST_SCRATCH_ROOT) {
    await item('Deleted screen').getByRole('checkbox').check();
    await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'trash.png') });
  }
  await restore('Deleted screen');
  assert.equal((await call('design.board.open', { id, boardId })).screens[0].id, screen.id);
  await tab.goto(url + design);
  await tab.getByRole('button', { name: 'Move board to Trash' }).click();
  await tab.waitForURL(value => !value.searchParams.has('board'));
  await tab.goto(url + '/trash');
  await restore('Deleted board');
  assert.equal((await call('design.board.open', { id, boardId })).screens.length, 1);
  await tab.goto(url + '/apps');
  await tab.getByRole('button', { name: 'Move app to Trash' }).click();
  await tab.getByText('Trash fixture', { exact: true }).waitFor({ state: 'detached' });
  await tab.goto(url + '/trash');
  await restore('Trash fixture');
  assert.equal((await call('apps.list', {}))[0].id, id);
  await call('apps.delete', { id });
  await tab.reload();
  const { items: [{ id: trashId }] } = await call('trash.list', {});
  const turn = send(tab, [{ toolId: 'trash.purge', input: { ids: [trashId] } }]);
  void turn.catch(() => {});
  const card = tab.getByRole('dialog', { name: 'Confirm action' });
  await card.waitFor();
  assert.equal((await call('trash.list', {})).items.length, 1);
  await tab.frameLocator('iframe[title="Confirm action"]').getByRole('button', { name: 'Allow once' }).click();
  toolOutput((await turn).results[0], 'trash.purge');
  await tab.reload();
  assert.deepEqual((await call('trash.list', {})).items, []);
  const another = await call('apps.create', { name: 'Purge by owner', platform: 'react' });
  await call('apps.delete', { id: another.id });
  await tab.reload();
  await item('Purge by owner').getByRole('checkbox').check();
  await tab.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await tab.getByRole('dialog', { name: 'Delete permanently?' }).getByRole('button', { name: 'Delete permanently' }).click();
  await item('Purge by owner').waitFor({ state: 'detached' });
  assert.deepEqual((await call('trash.list', {})).items, []);
});
