import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('the Expo page starts a cloud build only after the owner confirms, and says what is missing', { timeout: 120_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true });
  const { id } = await f.call('apps.create', { name: 'Cloud', platform: 'expo' });
  const page = await f.page('/expo?app=' + id);
  page.setDefaultTimeout(15_000);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an Expo cloud build?' });
  await dialog.getByText(/build quota/).waitFor();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await dialog.count(), 0, 'Cancel closes the card without starting anything');
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start build' }).click();
  // The fixture app has no android package and no Expo token, so nothing may start. The refusal names the fix.
  await page.getByRole('alert').filter({ hasText: /android\.package|expo-dev-client|Secrets page/ }).waitFor();
  assert.deepEqual(await f.call('expo.dev_build_status', { id }), { started: false });
  await page.close();
});

test('a raw or agent-supplied call cannot start a cloud build without the owner window', { timeout: 60_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true });
  const { id } = await f.call('apps.create', { name: 'Cloud', platform: 'expo' });
  assert.equal((await f.request('expo.dev_build', { id })).status, 403);
});
