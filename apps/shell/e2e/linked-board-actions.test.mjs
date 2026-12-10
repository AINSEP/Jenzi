import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { openPreviewFrame } from './preview-frame.fixture.mjs';

test('Preview frame fixture reaches its actual sandboxed loopback document', { timeout: 90_000 }, async t => {
  const { url, call, page } = await actionFixture(t, { previewListeners: true });
  const { id } = await call('apps.create', { name: 'Preview frame fixture origin', platform: 'linked' });
  const { artifact } = await call('workspace.preview', { id });
  const shell = await page('/apps');
  const exportTab = await shell.context().newPage();
  const document = new URL(artifact.webUrl);
  const loaded = exportTab.waitForResponse(response => response.url() === document.href, { timeout: 15000 });
  void loaded.catch(() => {});
  exportTab.on('requestfailed', request => {
    if (request.url() === document.href) t.diagnostic(request.failure()?.errorText);
  });
  await openPreviewFrame(exportTab, url, artifact.webUrl);
  assert.equal((await loaded).status(), 200);
});

test('agent switches the running Board to Soft pastel without a source change', { timeout: 155_000 }, async t => {
  const { call, page, turn } = await actionFixture(t, { previewListeners: true });
  const { id } = await call('apps.create', { name: 'Board actions', platform: 'linked' });
  const before = await call('workspace.read_source', { id });
  const tab = await page('/live-preview?app=' + id);
  const web = tab.frameLocator('iframe[title="React web preview"]');
  await web.locator('main[data-look="glass"]').waitFor({ timeout: 80_000 });
  const { artifact } = await call('workspace.preview', { id });
  const endpoint = /^EXPO_PUBLIC_BOARD_API=(\S+) /.exec(artifact.nativeCommand)[1] + '/board';
  const read = { toolId: 'workspace.board', input: {} };
  const theme = { toolId: 'workspace.board', input: { command: { type: 'theme', id: 'pastel' } } };
  const { results: [initial, updated] } = await turn([read, theme], id);
  assert.equal(toolOutput(initial, read.toolId).theme, 'glass');
  assert.equal(toolOutput(updated, theme.toolId).theme, 'pastel');
  assert.equal((await (await fetch(endpoint)).json()).theme, 'pastel');
  await web.locator('main[data-look="pastel"]').waitFor();
  const add = { toolId: 'workspace.board', input: { command: { type: 'add', title: 'Agent-added Board task' } } };
  const added = toolOutput((await turn([add], id)).results[0], add.toolId).tasks.find(task => task.title === add.input.command.title);
  assert.ok(added);
  const toggle = { toolId: 'workspace.board', input: { command: { type: 'toggle', id: added.id } } };
  const toggled = toolOutput((await turn([toggle], id)).results[0], toggle.toolId).tasks.find(task => task.id === added.id);
  assert.equal(toggled.done, true);
  const after = await call('workspace.read_source', { id });
  assert.deepEqual(after.revision, before.revision);
  assert.deepEqual(after.files, before.files);
});
