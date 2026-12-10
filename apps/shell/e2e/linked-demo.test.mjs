import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { openExpoWebExport } from './expo-web-export.fixture.mjs';

const visible = (locator, timeout = 12_000) => locator.waitFor({ state: 'visible', timeout });

test('one linked revision syncs tasks and looks, shares a rule, and retains the last working pair', { timeout: 285_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-linked-e2e-'));
  process.env.JENZI_SHELL_DATA_DIR = data;
  process.env.JENZI_PORT ??= '5411';
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); await shell?.close(); }
    finally { await rm(data, { recursive: true, force: true }); }
  });
  shell = await startShell();
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const call = async (tool, input) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 1200));
    return body;
  };
  const { id } = await call('apps.create', { name: 'Fieldnotes', platform: 'linked' });
  const ready = await call('workspace.preview', { id });
  assert.ok(ready.artifact?.webUrl && ready.artifact?.expoUrl, ready.error);
  const source = await call('workspace.read_source', { id });
  assert.equal(ready.artifact.revision, source.revision.revisionId);
  assert.ok(source.files['package-lock.json'].includes('"lucide-react"'));
  assert.ok(source.files['package-lock.json'].includes('"react-native-safe-area-context"'));
  const page = await browser.newPage({ viewport: { width: 1370, height: 926 }, reducedMotion: 'reduce' });
  const browserMessages = [];
  page.on('console', (message) => { if (message.type() === 'error') browserMessages.push(message.text()); });
  page.on('pageerror', (error) => browserMessages.push(error.message));
  const screenshots = process.env.JENZI_E2E_SCREENSHOTS && resolve(process.env.JENZI_E2E_SCREENSHOTS);
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const shot = (file) => screenshots && page.screenshot({ path: join(screenshots, file) });
  const web = page.frameLocator('iframe[title="React web preview"]');
  const exportPage = await page.context().newPage();
  let phone = await openExpoWebExport(exportPage, shell.url, ready.artifact.expoUrl);
  const title = 'Small steps.';
  const seeded = 'Write the launch brief';
  await page.goto(shell.url + '/live-preview?app=' + id);
  await Promise.all([visible(web.getByRole('heading', { name: /Small steps/ })),
    visible(phone.getByRole('heading', { name: /Small steps/ }))]).catch(error => {
    throw new Error(error.message + '\nBrowser errors: ' + browserMessages.join(' | '));
  });
  await visible(web.getByRole('checkbox', { name: seeded }));
  await visible(phone.getByRole('checkbox', { name: seeded }));
  const revision = page.locator('.linked-preview');
  assert.equal(await revision.getAttribute('data-revision'), source.revision.revisionId);
  await shot('01-linked-board.png');

  const phoneFrame = exportPage.locator('iframe[title="Expo web export"]');
  const narrowPhoneMetrics = [];
  for (const width of [320, 363, 390]) {
    await phoneFrame.evaluate((iframe, width) => { iframe.style.width = width + 'px'; }, width);
    const field = phone.getByRole('textbox', { name: 'New task' });
    await field.fill('12 field notes');
    narrowPhoneMetrics.push(await field.evaluate((input) => {
      const { width, height } = input.getBoundingClientRect();
      return { viewport: innerWidth, content: document.documentElement.scrollWidth, width, height, value: input.value };
    }));
    if (screenshots && width === 363) await phoneFrame.screenshot({ path: join(screenshots, '01-fieldnotes-phone.png') });
  }
  await phone.getByRole('textbox', { name: 'New task' }).fill('');
  await phoneFrame.evaluate(iframe => { iframe.style.width = ''; });
  for (const { viewport, content, width, height, value } of narrowPhoneMetrics) {
    assert.ok(width >= 44 && height >= 44, `Fieldnotes at ${viewport}px has a ${width}×${height}px text input, expected at least 44×44`);
    assert.ok(content <= viewport, `Fieldnotes overflows at ${viewport}px`);
    assert.equal(value, '12 field notes');
  }
  assert.deepEqual(narrowPhoneMetrics.map(({ viewport }) => viewport), [320, 363, 390]);
  await visible(phone.getByText('New task', { exact: true }));

  const task = 'Pair test from web';
  await web.getByRole('textbox', { name: 'New task' }).fill(task);
  await web.getByRole('button', { name: 'Add task' }).click();
  await visible(phone.getByRole('checkbox', { name: task })).catch((error) => {
    throw new Error(error.message + '\nBrowser errors: ' + browserMessages.join(' | '));
  });
  await phone.getByRole('checkbox', { name: task }).click();
  await visible(web.getByRole('checkbox', { name: task, checked: true }));
  await shot('02-task-completed-on-phone.png');

  for (const [name, key, ink] of [
    ['Clean light', 'light', 'rgb(23, 43, 51)'], ['Neo-brutalist', 'bold', 'rgb(33, 22, 43)'], ['Soft pastel', 'pastel', 'rgb(56, 37, 67)'],
  ]) {
    await web.getByRole('button', { name, exact: true }).click();
    await visible(web.getByRole('button', { name, pressed: true }));
    const heading = phone.getByRole('heading', { name: /Small steps/ });
    let color;
    for (let tries = 0; tries < 20; tries++) {
      color = await heading.evaluate((node) => getComputedStyle(node).color);
      if (color === ink) break;
      await wait(200);
    }
    assert.equal(color, ink, 'Expo renders the selected ' + name + ' palette');
    await shot('03-theme-' + key + '.png');
  }
  await phone.getByRole('button', { name: 'Dark glass', exact: true }).click();
  // The web preview opens on the Ledger design, where the default look is labeled as that design's palette.
  await visible(web.getByRole('button', { name: 'Design palette (web)', pressed: true }));
  await web.getByRole('button', { name: 'Add task' }).click();
  await visible(web.getByRole('alert').filter({ hasText: 'Enter a task title' }));
  const field = web.getByRole('textbox', { name: 'New task' });
  await field.fill('Enter key proof');
  await field.press('Enter');
  await visible(phone.getByRole('checkbox', { name: 'Enter key proof' }));
  await web.getByRole('button', { name: 'To do' }).click();
  for (const title of ['Enter key proof', 'Write the launch brief', 'Review the mobile layout', 'Connect the staging API']) {
    await web.getByRole('checkbox', { name: title }).click();
  }
  await visible(web.getByText('No tasks here yet'));
  await phone.getByRole('button', { name: 'To do' }).click();
  await visible(phone.getByText('No tasks here yet'));
  await shot('07-shared-empty-state.png');
  await web.getByRole('button', { name: 'All tasks' }).click();
  await phone.getByRole('button', { name: 'All tasks' }).click();
  const path = 'packages/core/logic.ts';
  const logic = source.files[path].replace('maxTitleLength = 100', 'maxTitleLength = 17');
  const edited = await call('workspace.write_files', { id, revision: source.revision, files: { [path]: logic } });
  assert.notEqual(edited.revision.revisionId, source.revision.revisionId);
  const rebuilt = await call('workspace.preview', { id });
  assert.equal(rebuilt.artifact?.revision, edited.revision.revisionId, rebuilt.error);
  phone = await openExpoWebExport(exportPage, shell.url, rebuilt.artifact.expoUrl);
  for (const surface of [web, phone]) {
    await visible(surface.locator('input[maxlength="17"]'));
    await visible(surface.getByRole('checkbox', { name: task, checked: true }));
  }
  const current = await revision.getAttribute('data-revision');
  assert.equal(current, edited.revision.revisionId);
  const workspace = await browser.newPage({ viewport: { width: 1370, height: 926 } });
  await workspace.goto(shell.url + '/workspace?app=' + id);
  await visible(workspace.getByRole('heading', { name: 'Fieldnotes', level: 1 }));
  await workspace.getByRole('tab', { name: 'Preview' }).click();
  await visible(workspace.frameLocator('iframe[title="React web preview"]').getByRole('heading', { name: /Small steps/ }));
  await visible(workspace.getByRole('button', { name: 'Open on a real phone' }));
  assert.equal(await workspace.locator('.linked-preview').getAttribute('data-revision'), current);
  if (screenshots) await workspace.screenshot({ path: join(screenshots, '05-linked-in-workspace.png') });

  await call('workspace.save_file', {
    id, revision: edited.revision, path: 'apps/mobile/src/App.tsx', content: 'export default function Broken( {',
  });
  await visible(page.getByRole('alert').filter({ hasText: /Expo build failed/ }), 90_000);
  assert.equal(await revision.getAttribute('data-revision'), current);
  await visible(workspace.getByRole('alert').filter({ hasText: /Expo build failed/ }), 20_000);
  assert.equal(await workspace.locator('.linked-preview').getAttribute('data-revision'), current);
  await visible(web.getByRole('heading', { name: new RegExp(title) }));
  const lastGood = await call('workspace.preview', { id });
  assert.equal(lastGood.artifact?.expoUrl, rebuilt.artifact.expoUrl);
  phone = await openExpoWebExport(exportPage, shell.url, lastGood.artifact.expoUrl);
  await visible(phone.getByRole('heading', { name: /Small steps/ }));
  await shot('04-last-good-pair.png');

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
    try { await browser?.close(); await shell?.close(); }
    finally { await rm(data, { recursive: true, force: true }); }
  });
  shell = await startShell({ defaultDataDir: data });
  const result = await fetch(shell.url + '/api/tools/call', { method: 'POST',
    headers: { origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Narrow Fieldnotes', platform: 'linked' } }) });
  assert.equal(result.status, 200);
  const { id } = await result.json();
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1024, height: 760 } });
  await page.goto(shell.url + '/workspace?app=' + id);
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  // Open the dock from the top bar without leaving the workspace.
  if (!await dock.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await visible(dock);
  await page.getByRole('tab', { name: 'Preview' }).click();
  const web = page.locator('iframe[title="React web preview"]');
  const phone = page.getByRole('region', { name: 'Real phone preview' });
  await visible(web, 60_000);
  await visible(phone, 60_000);
  const [webBox, phoneBox, previewBox] = await Promise.all([web.boundingBox(), phone.boundingBox(),
    page.getByRole('tabpanel', { name: 'Preview' }).boundingBox()]);
  assert.ok(webBox.width >= 300, `The assistant squeezed the React preview to ${Math.round(webBox.width)}px`);
  assert.ok(webBox.width >= previewBox.width - 24, 'React takes the available workbench width');
  assert.ok(webBox.y >= phoneBox.y + phoneBox.height, 'The phone controls stay above the web app');
});
