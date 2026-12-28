import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { openPreviewFrame } from './preview-frame.fixture.mjs';

test('a note added on React web survives on a second web page and a reload', { timeout: 140_000 }, async t => {
  const { url: shellUrl, call, page, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Board fields', platform: 'linked' });
  const tab = await page('/live-preview?app=' + id);
  const web = tab.frameLocator('iframe[title="React web preview"]');
  await web.getByRole('textbox', { name: 'New task' }).waitFor({ timeout: 80_000 });
  const { artifact } = await call('workspace.preview', { id });
  const exportTab = await tab.context().newPage();
  const other = await openPreviewFrame(exportTab, shellUrl, artifact.webUrl);
  await other.getByRole('textbox', { name: 'New task' }).waitFor({ timeout: 20_000 });
  const url = /^EXPO_PUBLIC_BOARD_API=(\S+) /.exec(artifact.nativeCommand)[1] + '/board';
  async function board(pane, command, expectedStatus = 200) {
    const result = await pane.locator('body').evaluate(async (_body, { url, command }) => {
      const response = await fetch(url, command && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      });
      return { status: response.status, body: response.status === 200 ? await response.json() : null };
    }, { url, command });
    assert.equal(result.status, expectedStatus, command?.type);
    return result.body;
  }
  const title = 'Keep this note across panes';
  const fields = { note: 'Written on web', points: 3, pinned: true };
  const added = await board(web, { type: 'add', title, fields });
  const task = added.tasks.find(row => row.title === title);
  assert.deepEqual((await board(other)).tasks.find(row => row.id === task.id)?.fields, fields,
    'The trusted Board API dropped the fields sent by the web pane');

  // The second page builds its frame by script, so a plain reload would leave it empty: open the frame again.
  await Promise.all([tab.reload(), openPreviewFrame(exportTab, shellUrl, artifact.webUrl)]);
  await web.getByRole('textbox', { name: 'New task' }).waitFor();
  await other.getByRole('textbox', { name: 'New task' }).waitFor();
  for (const pane of [web, other]) {
    assert.deepEqual((await board(pane)).tasks.find(row => row.id === task.id)?.fields, fields);
  }
  const patch = { note: 'Edited on the second page', detail: 'é'.repeat(500), detailTwo: 'é'.repeat(500), detailThree: 'é'.repeat(500) };
  // The actual byte length is above the old 2048-byte limit.
  await board(other, { type: 'set', id: task.id, fields: patch });
  await board(web, { type: 'toggle', id: task.id });
  await board(other, { type: 'theme', id: 'pastel' });
  const beforeInvalid = await board(web);
  const current = beforeInvalid.tasks.find(row => row.id === task.id);
  assert.deepEqual(current.fields, { ...fields, ...patch });
  assert.equal(current.done, true);
  const read = { toolId: 'workspace.board', input: {} };
  assert.deepEqual(toolOutput((await turn([read], id)).results[0], read.toolId), beforeInvalid);

  const invalid = [
    { 'bad-key': true }, { note: 'a'.repeat(501) }, { note: ['not a scalar'] },
    Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['key' + i, i])),
    { key1: 1, key2: 2, key3: 3 }, // Merging into the six existing keys would make nine.
  ];
  for (const fields of invalid) {
    await board(other, { type: 'set', id: task.id, fields }, 400);
    assert.deepEqual(await board(web), beforeInvalid);
  }
  const tooManyBytes = Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['part' + i, '漢'.repeat(500)]));
  await board(web, { type: 'add', title: 'Too many bytes', fields: tooManyBytes }, 413);
  assert.deepEqual(await board(other), beforeInvalid);
});
