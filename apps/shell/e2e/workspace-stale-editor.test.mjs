import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a stale Code draft survives a refused save and cannot overwrite a newer revision', { timeout: 100_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await fx.call('apps.create', { name: 'Concurrent Code edit', platform: 'vue' });
  const read = () => fx.call('workspace.read_source', { id });
  const path = 'src/main.js';
  const initial = await read();
  const draft = 'export const title = "Draft in the first window";\n';
  const committed = 'export const title = "Saved in the second window";\n';

  const page = await fx.page('/workspace?app=' + id + '&tab=code&file=' + encodeURIComponent(path));
  const editor = page.getByRole('textbox', { name: 'Editor for ' + path, exact: true });
  await editor.waitFor();
  assert.equal(await editor.inputValue(), initial.files[path]);
  await editor.fill(draft);

  const newer = await fx.call('workspace.save_file', { id, revision: initial.revision, path, content: committed });
  assert.ok(newer.revision.generation > initial.revision.generation);
  assert.equal(newer.files[path], committed);

  const refused = page.waitForResponse(response => response.request().postDataJSON()?.tool === 'workspace.save_file');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const response = await refused;
  assert.deepEqual(response.request().postDataJSON().input, { id, path, content: draft, revision: initial.revision });
  assert.equal(response.status(), 400);
  await page.getByRole('alert').filter({ hasText: 'The project changed. Reload the workspace or start a new turn before saving.' }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.equal((await read()).files[path], committed);

  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.reload();
  await editor.waitFor();
  assert.equal(await editor.inputValue(), committed);
});
