import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const button = (area, name) => area.getByRole('button', { name, exact: true });

test('saving a card rename returns keyboard focus to that app and keeps the new name', { timeout: 150_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  await fx.call('apps.create', { name: 'First project', platform: 'react' });
  await fx.call('apps.create', { name: 'Second project', platform: 'vue' });
  const page = await fx.page('/apps');
  await button(page, 'Rename First project').press('Enter');
  const field = page.getByRole('textbox', { name: 'Rename app' });
  await field.fill('Renamed project');
  await field.press('Enter');
  const renamed = button(page, 'Rename Renamed project');
  await renamed.waitFor();
  await page.waitForFunction(() => document.activeElement !== document.body, undefined, { timeout: 3000 })
    .catch(() => {});
  const restored = await renamed.evaluate(element => element === document.activeElement);
  await page.reload();
  await renamed.waitFor();
  await button(page, 'Rename Second project').waitFor();
  assert.ok(restored, 'Saving left keyboard focus outside the renamed card');
});

test('keyboard replacement focuses the value and returns to the original row on save', { timeout: 150_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  await fx.call('secrets.save', { name: 'FIRST_SAMPLE', value: 'one' });
  await fx.call('secrets.save', { name: 'SECOND_SAMPLE', value: 'two' });
  const page = await fx.page('/secrets');
  const row = page.getByRole('row').filter({ hasText: 'FIRST_SAMPLE' });
  const replace = row.getByRole('button', { name: 'Replace' });
  const form = page.getByRole('form', { name: 'Custom secret', exact: true });
  const value = form.getByLabel('Secret value', { exact: true });
  const cancel = form.getByRole('button', { name: 'Cancel' });
  await replace.press('Enter');
  await cancel.waitFor();
  const opened = await value.evaluate(input => input === document.activeElement);
  await value.fill('changed');
  await value.press('Enter');
  await cancel.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.textContent === 'Replace', undefined, { timeout: 3000 })
    .catch(() => {});
  const returned = await replace.evaluate(button => button === document.activeElement);
  assert.deepEqual({ opened, returned }, { opened: true, returned: true });
});
