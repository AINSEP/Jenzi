import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindSecrets } from '../server/composition/slices/secrets.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 105_000 };
const globalLabel = 'Jenzi (all projects)';
const key = 'TEST_SCOPED_KEY';
const option = id => 'option[value="' + id + '"]';
const secret = () => 'fixture-' + randomUUID();
const posted = request => request.url().endsWith('/api/tools/call') && request.method() === 'POST'
  && request.postDataJSON()?.tool === 'secrets.save';

async function fixture(t, scoped = false) {
  const fx = await actionFixture(t, { sandbox: true });
  const create = name => fx.call('apps.create', { name, platform: 'react' });
  const app = await create('Pantry');
  const other = await create('Bakery');
  const tab = await browserTab(fx, scoped ? '/secrets?app=' + app.id : '/secrets');
  const form = tab.getByRole('form', { name: 'Custom secret' });
  const scope = form.getByLabel('Scope', { exact: true });
  await scope.locator(option(app.id)).waitFor({ state: 'attached' });
  const name = form.getByLabel('Secret name', { exact: true });
  const field = form.getByLabel('Secret value', { exact: true });
  const save = form.getByRole('button', { name: 'Save secret' });
  const rows = () => fx.call('secrets.list', {});
  const resolver = bindSecrets(fx.profile, () => fx.call('apps.list', {}));
  const submissions = [];
  tab.on('request', request => {
    if (posted(request)) submissions.push(request.postDataJSON().input.appId);
  });
  return { fx, tab, app, other, form, scope, name, field, save, submissions, rows, resolver };
}

test('an invalid name preserves the selected app and all draft fields through a name-only retry', timeout, async t => {
  const { fx, tab, app, other, form, scope, name, field, save, submissions, rows, resolver } = await fixture(t);
  const main = secret();
  const extra = secret();
  const exposed = text => text.includes(main) || text.includes(extra);
  let leaked = false;
  tab.on('console', message => { leaked ||= exposed(message.text()); });
  await scope.selectOption(app.id);
  await name.fill('bad name!');
  await field.fill(main);
  await form.getByRole('button', { name: 'Add value' }).click();
  await form.getByLabel('Field name 1').fill('region');
  await form.getByLabel('Field value 1', { exact: true }).fill(extra);
  await save.click();
  await form.getByRole('alert').waitFor();
  assert.equal(await scope.inputValue(), app.id);
  assert.equal(await name.inputValue(), 'bad name!');
  assert.equal(await name.getAttribute('aria-invalid'), 'true');
  assert.notEqual(await scope.getAttribute('aria-invalid'), 'true');
  assert.notEqual(await field.getAttribute('aria-invalid'), 'true');
  assert.ok(await field.inputValue() === main && await field.getAttribute('type') === 'password');
  assert.equal(await form.getByLabel('Field name 1').inputValue(), 'region');
  assert.ok(await form.getByLabel('Field value 1', { exact: true }).inputValue() === extra);
  assert.deepEqual(await rows(), []);
  assert.ok(!exposed(await tab.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href, document.body.innerText]))));
  await name.fill(key);
  await save.click();
  await tab.getByRole('row', { name: new RegExp(key) }).waitFor();
  assert.ok(submissions.length && submissions.every(id => id === app.id));
  assert.deepEqual((await rows()).map(row => [row.name, row.appId]), [[key, app.id]]);
  assert.ok(await resolver.openForTool({ appId: app.id, name: key }) === main);
  assert.ok(await resolver.openForTool({ appId: app.id, name: key, field: 'region' }) === extra);
  for (const appId of [undefined, other.id]) assert.ok(await resolver.openForTool({ appId, name: key }) === undefined);
  assert.ok(await field.inputValue() === '');
  const read = { toolId: 'secrets.list', input: {}, read: true };
  const turn = await fx.turn([read], other.id);
  // Every chat can list a saved key's name and scope. Its value stays with the app it was saved for (checked above).
  assert.deepEqual(toolOutput(turn.results[0], read.toolId), await rows());
  const incidents = await readFile(join(fx.profile, 'observability', 'incidents.jsonl'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const sealed = await readFile(join(fx.profile, 'secrets.json'), 'utf8');
  assert.ok(!leaked && !exposed(JSON.stringify([turn, incidents, sealed, await tab.content(), await fx.log()])));
});

test('global custom credentials require an explicit choice', timeout, async t => {
  const { tab, form, scope, name, field, save, submissions, rows } = await fixture(t);
  assert.notEqual(await scope.locator('option:checked').innerText(), globalLabel);
  await name.fill(key);
  await field.fill(secret());
  if (await save.isEnabled()) {
    await save.click();
    await form.getByRole('alert').waitFor();
    assert.equal(await scope.getAttribute('aria-invalid'), 'true');
  }
  assert.deepEqual(submissions, []);
  await scope.selectOption({ label: globalLabel });
  await save.click();
  await tab.getByRole('row', { name: new RegExp(key) }).waitFor();
  assert.deepEqual((await rows()).map(row => [row.name, row.appId]), [[key, undefined]]);
});

test('a removed scope cannot become global on rejection or retry', timeout, async t => {
  const { fx, app, form, scope, name, field, save, submissions, rows } = await fixture(t);
  await scope.selectOption(app.id);
  await name.fill(key);
  const value = secret();
  await field.fill(value);
  await fx.call('apps.delete', { id: app.id });
  await save.click();
  await form.getByRole('alert').waitFor();
  assert.equal(await scope.getAttribute('aria-invalid'), 'true');
  assert.notEqual(await scope.locator('option:checked').innerText(), globalLabel);
  assert.ok(await field.inputValue() === value);
  // A retry is refused by the page, or by the server if the page still lists the app. Both end in the alert.
  await save.click();
  await form.getByRole('alert').waitFor();
  assert.equal(await scope.getAttribute('aria-invalid'), 'true');
  assert.ok(submissions.every(id => id === app.id));
  assert.deepEqual(await rows(), []);
});

test('switching the app during an unsaved draft clears it before another scope can save it', timeout, async t => {
  const { tab, app, other, scope, name, field, rows } = await fixture(t, true);
  assert.equal(await scope.inputValue(), 'global');
  await scope.selectOption(app.id);
  await name.fill(key);
  await field.fill(secret());
  await tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('combobox', { name: 'Switch app' }).selectOption(other.id);
  await tab.waitForURL(url => url.pathname === '/secrets' && url.searchParams.get('app') === other.slug);
  await scope.locator(option(other.id)).waitFor({ state: 'attached' });
  await tab.waitForFunction(() => document.querySelector('#jenzi-secret-scope')?.value === 'global');
  assert.ok(await name.inputValue() === '' && await field.inputValue() === '');
  assert.deepEqual(await rows(), []);
});

test('Replace clears a stale Add error and Delete names and confirms only the selected credential', timeout, async t => {
  const { fx, tab, app, other, form, scope, name, field, save, rows } = await fixture(t);
  for (const appId of [app.id, other.id]) await fx.call('secrets.save', { appId, name: key, value: secret() });
  await tab.reload();
  const row = tab.getByRole('row', { name: new RegExp(key) }).filter({ hasText: app.name });
  await row.waitFor();
  await scope.selectOption(app.id);
  await name.fill('bad name!');
  await field.fill(secret());
  await save.click();
  await form.getByRole('alert').waitFor();
  await row.getByRole('button', { name: 'Replace' }).click();
  await form.getByRole('button', { name: 'Cancel' }).waitFor();
  assert.equal(await form.getByRole('alert').count(), 0);
  assert.ok(await field.inputValue() === '');
  await form.getByRole('button', { name: 'Cancel' }).click();
  const remove = row.getByRole('button', { name: new RegExp('Delete.*' + key + '.*' + app.name, 'i') });
  const dialog = tab.getByRole('alertdialog', { name: /delete/i });
  await remove.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), new RegExp(key));
  assert.match(await dialog.innerText(), new RegExp(app.name));
  assert.equal((await rows()).length, 2);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await rows()).length, 2);
  await remove.click();
  await dialog.getByRole('button', { name: /delete/i }).click();
  await row.waitFor({ state: 'detached' });
  assert.deepEqual((await rows()).map(item => item.appId), [other.id]);
});
