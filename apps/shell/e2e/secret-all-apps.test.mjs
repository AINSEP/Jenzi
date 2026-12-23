import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 105_000 };
const secret = () => 'fixture-' + randomUUID();
const chooseAgain = /Choose an available app/;

async function fixture(t) {
  const fx = await actionFixture(t, { sandbox: true });
  const app = await fx.call('apps.create', { name: 'Pantry', platform: 'react' });
  const save = appId => fx.call('secrets.save', { name: 'EXPO_TOKEN', appId, value: secret() });
  const open = async () => {
    const tab = await browserTab(fx, '/secrets?app=' + app.id);
    const card = tab.locator('.jenzi-secret-tokens section')
      .filter({ has: tab.getByRole('heading', { name: 'Expo access token', exact: true }) });
    const form = tab.getByRole('form', { name: 'Custom secret' });
    await form.getByLabel('Scope', { exact: true }).locator('option[value="' + app.id + '"]').waitFor({ state: 'attached' });
    return { tab, card, form };
  };
  return { fx, app, save, open };
}

test('all-apps wording is truthful, and a failed move reloads the list so the next try works', timeout, async t => {
  const { fx, app, save, open } = await fixture(t);
  await save(app.id);
  const wide = await save(undefined);
  const { tab, card } = await open();
  await card.getByLabel('Used by').selectOption('all');
  await card.getByText('Will replace the token other apps use. This app keeps its own.').waitFor();
  await tab.getByRole('button', { name: 'Delete EXPO_TOKEN · Jenzi (all projects)' }).click();
  await tab.getByText(/This removes it for every app\./).waitFor();
  await tab.getByRole('button', { name: 'Cancel', exact: true }).click();
  const move = async () => {
    await tab.getByRole('button', { name: 'Use for all apps EXPO_TOKEN · Pantry' }).click();
    await tab.getByText(/every app without its own then uses this one/).waitFor();
    await tab.getByRole('button', { name: 'Replace the all-apps one' }).click();
  };
  await tab.getByRole('button', { name: 'Use for all apps EXPO_TOKEN · Pantry' }).waitFor();
  // The all-apps token changes behind the page, so the first move names a token that is gone.
  await fx.call('secrets.save', { id: wide.id, value: secret() });
  await move();
  await tab.getByRole('alert').filter({ hasText: 'The saved token changed.' }).waitFor();
  await move();
  await tab.getByRole('button', { name: 'Use for all apps EXPO_TOKEN · Pantry' }).waitFor({ state: 'detached' });
  assert.deepEqual((await fx.call('secrets.list', {})).map(row => row.appId), [undefined]);
});

test('"This app only" for a deleted app is refused on save and retry, never saved for all apps', timeout, async t => {
  const { fx, app, open } = await fixture(t);
  const { tab, card, form } = await open();
  const appIds = [];
  tab.on('request', request => {
    if (request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool === 'secrets.save') {
      appIds.push(request.postDataJSON().input.appId);
    }
  });
  await card.getByLabel('Used by').selectOption('app');
  await card.getByLabel('Expo access token', { exact: true }).fill(secret());
  await form.getByLabel('Scope', { exact: true }).selectOption(app.id);
  await form.getByLabel('Secret name', { exact: true }).fill('TEST_SCOPED_KEY');
  await form.getByLabel('Secret value', { exact: true }).fill(secret());
  await fx.call('apps.delete', { id: app.id });
  await card.getByRole('button', { name: 'Save token' }).click();
  await tab.getByRole('alert').filter({ hasText: chooseAgain }).waitFor();
  await card.locator('button:disabled', { hasText: 'Save token' }).waitFor();
  await form.getByRole('button', { name: 'Save secret' }).click();
  await tab.getByRole('alert').filter({ hasText: chooseAgain }).waitFor();
  assert.deepEqual(appIds, [app.id]);
  assert.deepEqual(await fx.call('secrets.list', {}), []);
});

test('an in-progress app token keeps its scope when the saved app token is deleted', timeout, async t => {
  const { fx, app, save, open } = await fixture(t);
  const shared = await save(undefined);
  await save(app.id);
  const { card, form } = await open();
  const usedBy = card.getByLabel('Used by');
  assert.equal(await usedBy.inputValue(), 'app');
  await card.getByLabel('Replace Expo access token', { exact: true }).fill(secret());

  const { tab: other } = await open();
  const deleteOwn = other.getByRole('button', { name: 'Delete EXPO_TOKEN · Pantry' });
  await deleteOwn.click();
  await other.getByRole('button', { name: 'Delete', exact: true }).click();
  await deleteOwn.waitFor({ state: 'detached' });

  // Saving an unrelated secret refreshes the list without remounting the token form.
  await form.getByLabel('Secret name', { exact: true }).fill('TEST_REFRESH_KEY');
  await form.getByLabel('Secret value', { exact: true }).fill(secret());
  await form.getByRole('button', { name: 'Save secret' }).click();
  await card.getByRole('status').filter({ hasText: 'Saved for all apps' }).waitFor();
  assert.equal(await usedBy.inputValue(), 'app');

  await card.getByRole('button', { name: 'Save token' }).click();
  await card.getByRole('status').filter({ hasText: 'Saved for this app' }).waitFor();
  const tokens = (await fx.call('secrets.list', {})).filter(row => row.name === 'EXPO_TOKEN');
  assert.equal(tokens.find(row => !row.appId)?.id, shared.id);
  assert.ok(tokens.some(row => row.appId === app.id));
});
