import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNkAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');

test('an app can list, upload, replace and permanently delete Media in its own library', { timeout: 90_000 }, async t => {
  const { call, page, profile, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Media fixture', platform: 'react' });
  const other = await call('apps.create', { name: 'Other media fixture', platform: 'react' });
  const media = join(profile, app.id, 'media');
  await mkdir(media);
  const file = join(media, 'seed.png');
  await writeFile(file, pixel);
  const tab = await page('/workspace?app=' + app.slug);
  tab.on('console', message => { if (message.type() === 'error') t.diagnostic(message.text()); });
  tab.on('response', response => { if (response.status() >= 400) t.diagnostic(response.status() + ' ' + response.url()); });
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Media', exact: true }).click({ timeout: 15_000 });
  await tab.getByRole('heading', { name: 'seed.png', exact: true }).waitFor({ timeout: 12_000 }).catch(async error => {
    const state = await tab.locator('main').innerText();
    const result = await tab.evaluate(async id => {
      const response = await fetch('/api/app-media/' + id);
      return [response.status, await response.text()];
    }, app.id);
    throw new Error(state.slice(0, 1000) + ' ' + JSON.stringify(result), { cause: error });
  });
  assert.equal(await tab.getByText('Invalid Date').count(), 0);
  assert.equal(await tab.getByRole('option', { name: 'Trash', exact: true }).count(), 0);

  const toolbar = tab.locator('[data-jini-part="media.upload"]');
  await toolbar.locator('input[type="file"]').setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: pixel });
  await toolbar.getByRole('button', { name: 'Upload', exact: true }).click();
  await tab.getByRole('heading', { name: 'new.png', exact: true }).waitFor();
  assert.deepEqual(await readFile(join(media, 'new.png')), pixel);

  const replacement = Buffer.concat([pixel, Buffer.from('replacement')]);
  const actions = tab.getByRole('button', { name: 'Actions for "seed.png"' });
  await actions.click();
  await tab.getByRole('menuitem', { name: 'Replace file', exact: true }).click();
  const replace = tab.getByRole('dialog').locator('[data-jini-part="media.editor.replace"]');
  await replace.locator('input[type="file"]').setInputFiles({ name: 'replacement.png', mimeType: 'image/png', buffer: replacement });
  const replaced = tab.waitForResponse(response => response.url() === url + '/api/app-media/' + app.id &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.operation === 'replace');
  await replace.getByRole('button', { name: 'Replace file', exact: true }).click();
  assert.equal((await replaced).status(), 200);
  assert.deepEqual(await readFile(file), replacement);
  const editor = tab.getByRole('dialog');
  if (await editor.isVisible()) await tab.keyboard.press('Escape');
  await actions.click();
  await tab.getByRole('menuitem', { name: 'Delete permanently', exact: true }).click();
  const confirmation = tab.getByRole('alertdialog');
  await confirmation.waitFor();
  assert.ok((await readFile(file)).equals(replacement), 'The confirmation must keep the file until accepted');
  await confirmation.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await tab.getByRole('heading', { name: 'seed.png', exact: true }).waitFor({ state: 'hidden' });
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  const otherRows = await tab.evaluate(async url => (await fetch(url)).json(), url + '/api/app-media/' + other.id);
  assert.deepEqual(otherRows, []);
});

test('the Media filter tabs look like tabs and show which one is open', { timeout: 90_000 }, async t => {
  const { call, page } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Media tabs', platform: 'react' });
  const tab = await page('/media?app=' + app.slug);
  const tabs = tab.getByRole('tablist', { name: 'Media' }).getByRole('tab');
  await tabs.nth(2).waitFor({ timeout: 15_000 });
  const styles = await tabs.evaluateAll(buttons => buttons.map(button => {
    const { borderTopStyle, borderBottomColor, borderBottomWidth, backgroundColor } = getComputedStyle(button);
    return { selected: button.getAttribute('aria-selected'), borderTopStyle, backgroundColor, underline: borderBottomWidth + ' ' + borderBottomColor };
  }));
  for (const style of styles) assert.notEqual(style.borderTopStyle, 'outset', 'A tab is still the raw browser button');
  const open = styles.find(style => style.selected === 'true'), closed = styles.find(style => style.selected !== 'true');
  assert.notEqual(open.underline, closed.underline, 'Nothing shows which tab is open');
  if (process.env.JENZI_E2E_SCREENSHOTS) await tab.screenshot({ path: join(process.env.JENZI_E2E_SCREENSHOTS, 'media-tabs.png') });
});

test('an app chat lists, uploads, replaces, edits and deletes Media, with a card only for delete', { timeout: 120_000 }, async t => {
  const { call, turn, profile } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Media chat', platform: 'react' });
  const file = join(profile, app.id, 'media', 'chat.png');
  const replacement = Buffer.concat([pixel, Buffer.from('replacement')]);
  // No approval handler: a card on any of these fails the turn.
  const { results: [uploaded, replaced, updated, listed] } = await turn([
    { toolId: 'app_media.upload', input: { filename: 'chat.png', source: { base64: pixel.toString('base64') } } },
    { toolId: 'app_media.replace', input: { id: 'chat.png', source: { base64: replacement.toString('base64') } } },
    { toolId: 'app_media.update', input: { id: 'chat.png', metadata: { alt: 'Team photo' } } },
    { toolId: 'app_media.list', input: {}, read: true },
  ], app.id);
  assert.equal(toolOutput(uploaded, 'app_media.upload').id, 'chat.png');
  assert.equal(toolOutput(replaced, 'app_media.replace').byteSize, replacement.byteLength);
  assert.equal(toolOutput(updated, 'app_media.update').alt, 'Team photo');
  assert.deepEqual(toolOutput(listed, 'app_media.list').files.map(row => [row.id, row.alt]), [['chat.png', 'Team photo']]);
  assert.deepEqual(await readFile(file), replacement);

  const remove = [{ toolId: 'app_media.delete', input: { id: 'chat.png' } }];
  const denied = await turn(remove, app.id, { onApproval: () => 'deny' });
  assert.equal(denied.approvals, 1);
  assert.ok(denied.results[0].isError);
  assert.deepEqual(await readFile(file), replacement);
  const allowed = await turn(remove, app.id, { onApproval: card => {
    assert.match(card.html, /Delete chat\.png from Media chat/);
    return 'confirm';
  } });
  assert.equal(allowed.approvals, 1);
  assert.equal(toolOutput(allowed.results[0], 'app_media.delete').purged, true);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  for (const tool of ['app_media.list', 'app_media.upload', 'app_media.replace', 'app_media.update', 'app_media.delete']) {
    proveTool(t, tool, 'workspace');
  }
});
