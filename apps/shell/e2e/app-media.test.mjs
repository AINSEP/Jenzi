import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNHsAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const mediaPage = id => `/app-admin?app=${id}&section=media`;

test('the app library preserves file identity on replacement and permanently deletes the file', { timeout: 120_000 }, async t => {
  const { call, page, profile } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const first = await call('apps.create', { name: 'First library', platform: 'react' });
  const second = await call('apps.create', { name: 'Second library', platform: 'react' });
  const browser = await page(mediaPage(first.id));
  const grid = browser.locator('[data-jini-part="media.library"]');
  const read = path => browser.evaluate(async path => {
    const response = await fetch(path);
    return { status: response.status, type: response.headers.get('content-type'), body: await response.text() };
  }, path);

  await grid.getByLabel('File to upload').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: png });
  await grid.getByRole('button', { name: 'Upload', exact: true }).click();
  const card = grid.locator('[data-media-id]');
  await card.getByRole('heading', { name: 'sample.png' }).waitFor();
  const id = await card.getAttribute('data-media-id');
  const original = app => `/api/app-media/${app.id}/${id}/original`;
  assert.equal((await read(original(first))).type, 'image/png');
  assert.equal((await read(original(second))).status, 404);

  await card.getByRole('button', { name: 'Edit "sample.png"' }).click();
  const editor = browser.getByRole('dialog', { name: /^Editing / });
  await editor.getByRole('textbox', { name: 'Title', exact: true }).fill('Picture');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await card.getByRole('heading', { name: 'Picture' }).waitFor();
  await card.getByRole('button', { name: 'Edit "Picture"' }).click();
  await editor.getByLabel('File to upload').setInputFiles({ name: 'replacement.gif', mimeType: 'image/gif', buffer: gif });
  const replaced = browser.waitForResponse(response => response.url().endsWith('/replace') && response.ok());
  await editor.getByRole('button', { name: 'Replace file', exact: true }).click();
  assert.equal((await (await replaced).json()).media.id, id);
  assert.equal((await read(original(first))).type, 'image/gif');

  const switchApp = browser.getByRole('combobox', { name: 'Switch app' });
  await switchApp.selectOption({ label: second.name });
  await browser.getByText('No media found', { exact: true }).waitFor();
  await switchApp.selectOption({ label: first.name });
  await card.getByRole('heading', { name: 'Picture' }).waitFor();
  assert.equal(await card.getAttribute('data-media-id'), id);

  await card.getByRole('button', { name: 'Edit "Picture"' }).click();
  await editor.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await browser.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await card.waitFor({ state: 'detached' });
  assert.equal((await read(original(first))).status, 404);
  await assert.rejects(access(join(profile, first.id, 'media-library', id)), { code: 'ENOENT' });
});
