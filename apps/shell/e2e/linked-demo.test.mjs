import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';
import { startShell } from '../server/start.mjs';

const visible = (locator, timeout = 12_000) => locator.waitFor({ state: 'visible', timeout });

test('one linked revision syncs tasks and looks through the Board, shares a rule, and keeps the last working web page', { timeout: 285_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-linked-e2e-'));
  process.env.JENZI_SHELL_DATA_DIR = data;
  process.env.JENZI_PORT ??= '5411';
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unsealDirs({ root: profileGuidance({ profile: data }) });
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell();
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const call = async (tool, input) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 1200));
    return body;
  };
  const { id } = await call('apps.create', { name: 'Fieldnotes', platform: 'linked' });
  const ready = await call('workspace.preview', { id });
  assert.ok(ready.artifact?.webUrl && !('expoUrl' in ready.artifact), ready.error);
  const source = await call('workspace.read_source', { id });
  assert.equal(ready.artifact.revision, source.revision.revisionId);
  assert.ok(source.files['package-lock.json'].includes('"@jini-ai/ui"'));
  assert.ok(source.files['package-lock.json'].includes('"react-native-safe-area-context"'));
  const page = await browser.newPage({ viewport: { width: 1370, height: 926 }, reducedMotion: 'reduce' });
  await bindShellSession(page.context(), shell);
  const browserMessages = [];
  page.on('console', (message) => { if (message.type() === 'error') browserMessages.push(message.text()); });
  page.on('pageerror', (error) => browserMessages.push(error.message));
  const screenshots = process.env.JENZI_E2E_SCREENSHOTS && resolve(process.env.JENZI_E2E_SCREENSHOTS);
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const shot = (file) => screenshots && page.screenshot({ path: join(screenshots, file) });
  const web = page.frameLocator('iframe[title="React web preview"]');
  // The phone face has no web export. The shared Board API stands in for it.
  const endpoint = /^EXPO_PUBLIC_BOARD_API=(\S+) /.exec(ready.artifact.nativeCommand)[1] + '/board';
  const board = async command => (await fetch(endpoint, command && {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command),
  })).json();
  const title = 'Small steps.';
  const seeded = 'Write the launch brief';
  await page.goto(shell.url + '/live-preview?app=' + id);
  await visible(web.getByRole('heading', { name: /Small steps/ })).catch(error => {
    throw new Error(error.message + '\nBrowser errors: ' + browserMessages.join(' | '));
  });
  await visible(web.getByRole('checkbox', { name: seeded }));
  assert.ok((await board()).tasks.some(row => row.title === seeded));
  const revision = page.locator('.linked-preview');
  assert.equal(await revision.getAttribute('data-revision'), source.revision.revisionId);
  await shot('01-linked-board.png');

  const task = 'Pair test from web';
  await web.getByRole('textbox', { name: 'New task' }).fill(task);
  await web.getByRole('button', { name: 'Add task' }).click();
  await visible(web.getByRole('checkbox', { name: task }));
  const added = (await board()).tasks.find(row => row.title === task);
  assert.ok(added, 'The web page must write through the shared Board');
  await board({ type: 'toggle', id: added.id });
  await visible(web.getByRole('checkbox', { name: task, checked: true }));
  await shot('02-task-completed-on-board.png');

  for (const [name, key] of [['Clean light', 'light'], ['Neo-brutalist', 'bold'], ['Soft pastel', 'pastel']]) {
    await web.getByRole('button', { name, exact: true }).click();
    await visible(web.getByRole('button', { name, pressed: true }));
    assert.equal((await board()).theme, key);
    await shot('03-theme-' + key + '.png');
  }
  await board({ type: 'theme', id: 'glass' });
  // The web preview opens on the Ledger design, where the default look is labeled as that design's palette.
  await visible(web.getByRole('button', { name: 'Design palette (web)', pressed: true }));
  await web.getByRole('button', { name: 'Add task' }).click();
  await visible(web.getByRole('alert').filter({ hasText: 'Enter a task title' }));
  const field = web.getByRole('textbox', { name: 'New task' });
  await field.fill('Enter key proof');
  await field.press('Enter');
  await visible(web.getByRole('checkbox', { name: 'Enter key proof' }));
  await web.getByRole('button', { name: 'To do' }).click();
  for (const title of ['Enter key proof', 'Write the launch brief', 'Review the mobile layout', 'Connect the staging API']) {
    await web.getByRole('checkbox', { name: title }).click();
  }
  await visible(web.getByText('No tasks here yet'));
  await shot('07-shared-empty-state.png');
  await web.getByRole('button', { name: 'All tasks' }).click();
  const path = 'core/logic.ts';
  const logic = source.files[path].replace('maxTitleLength = 100', 'maxTitleLength = 17');
  const edited = await call('workspace.write_files', { id, revision: source.revision, files: { [path]: logic } });
  assert.notEqual(edited.revision.revisionId, source.revision.revisionId);
  const rebuilt = await call('workspace.preview', { id });
  assert.equal(rebuilt.artifact?.revision, edited.revision.revisionId, rebuilt.error);
  await visible(web.locator('input[maxlength="17"]'));
  await visible(web.getByRole('checkbox', { name: task, checked: true }));
  const current = await revision.getAttribute('data-revision');
  assert.equal(current, edited.revision.revisionId);
  const workspace = await browser.newPage({ viewport: { width: 1370, height: 926 } });
  await bindShellSession(workspace.context(), shell);
  await workspace.goto(shell.url + '/workspace?app=' + id);
  await visible(workspace.getByRole('heading', { name: 'Fieldnotes', level: 1 }));
  await workspace.getByRole('tab', { name: 'Preview' }).click();
  await visible(workspace.frameLocator('iframe[title="React web preview"]').getByRole('heading', { name: /Small steps/ }));
  await visible(workspace.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Web', exact: true, selected: true }));
  assert.equal(await workspace.locator('.linked-preview').getAttribute('data-revision'), current);
  if (screenshots) await workspace.screenshot({ path: join(screenshots, '05-linked-in-workspace.png') });

  await call('workspace.save_file', {
    id, revision: edited.revision, path: 'web/src/App.tsx', content: 'export default function Broken( {',
  });
  await visible(page.getByRole('alert').filter({ hasText: /Web build failed/ }), 90_000);
  assert.equal(await revision.getAttribute('data-revision'), current);
  await visible(workspace.getByRole('alert').filter({ hasText: /Web build failed/ }), 20_000);
  assert.equal(await workspace.locator('.linked-preview').getAttribute('data-revision'), current);
  await visible(web.getByRole('heading', { name: new RegExp(title) }));
  const lastGood = await call('workspace.preview', { id });
  assert.equal(lastGood.artifact?.webUrl, rebuilt.artifact.webUrl);
  await shot('04-last-good-web.png');

  const mono = await call('apps.create', { name: 'Browser only' });
  await call('workspace.offline_todo', { id: mono.id });
  const old = await call('workspace.preview', { id: mono.id });
  assert.ok(old.artifact?.html?.includes('Todo list'));
});

test('the web preview stays readable when the assistant narrows a desktop workspace', { timeout: 100_000 }, async t => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-linked-width-'));
  process.env.JENZI_PORT = '5411';
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unsealDirs({ root: profileGuidance({ profile: data }) });
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const result = await fetch(shell.url + '/api/tools/call', { method: 'POST',
    headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Narrow Fieldnotes', platform: 'linked' } }) });
  assert.equal(result.status, 200);
  const { id } = await result.json();
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1024, height: 760 } });
  await bindShellSession(page.context(), shell);
  await page.goto(shell.url + '/workspace?app=' + id);
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  // Open the dock from the top bar without leaving the workspace.
  if (!await dock.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await visible(dock);
  await page.getByRole('tab', { name: 'Preview' }).click();
  const web = page.locator('iframe[title="React web preview"]');
  await visible(web, 60_000);
  // Both opens on its Web face, so the phone controls are behind the Phone face, not above the web app.
  await visible(page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Web', exact: true, selected: true }));
  assert.equal(await page.getByRole('region', { name: 'Real phone preview' }).count(), 0);
  const [webBox, previewBox] = await Promise.all([web.boundingBox(), page.getByRole('tabpanel', { name: 'Preview' }).boundingBox()]);
  assert.ok(webBox.width >= 300, `The assistant squeezed the React preview to ${Math.round(webBox.width)}px`);
  assert.ok(webBox.width >= previewBox.width - 24, 'React takes the available workbench width');
  assert.equal(await page.locator('.linked-preview').evaluate(el => getComputedStyle(el).overflowY), 'visible',
    'The preview pane is the only scroller');
});
