import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { actionFixture, unseal } from './action-fixture.mjs';

/** Waits for keyboard focus on a row, and says which row holds focus and which holds the tab stop when it never arrives. */
async function focused(tree, row) {
  await row.and(tree.locator(':focus')).waitFor().catch(async failure => {
    const [focus, stop] = await tree.evaluate(node => [document.activeElement, node.querySelector('[tabindex="0"]')]
      .map(item => item?.getAttribute('data-tree-path') ?? item?.outerHTML.slice(0, 200)));
    throw new Error(`Focus is on ${focus}; the tab stop is on ${stop}`, { cause: failure });
  });
}

// Owner 12-14: the Code tab said "No files yet / Generated files appear here" for an app that has files, while it was still reading them.
test('The Code tab says it is loading, not "No files yet", while the source is still being read', { timeout: 90_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-code-loading-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unseal(data);
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const response = await fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Loading Files', platform: 'react' } }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const target = join(data, id, 'files', 'src/App.jsx');
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, 'export default function App() { return <h1>Hello</h1>; }\n');
  const longPath = 'src/WorkspaceComponentWithAnUnbrokenNameWiderThanTheFilesPanel.jsx';
  await writeFile(join(data, id, 'files', longPath), 'export default function Workspace() { return null; }\n');
  for (let i = 0; i < 22; i++) await writeFile(join(dirname(target), `Row${i}.js`), 'export {};\n');

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  await bindShellSession(page.context(), shell);
  page.setDefaultTimeout(20_000);
  const held = Promise.withResolvers();
  const releaseRefresh = Promise.withResolvers();
  t.after(() => releaseRefresh.resolve());
  const entered = Promise.withResolvers();
  let sourceReads = 0;
  await page.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool !== 'workspace.read_source') return route.fallback();
    sourceReads++;
    if (sourceReads > 1) {
      await releaseRefresh.promise;
      return route.fallback();
    }
    const response = await route.fetch();
    entered.resolve();
    await held.promise;
    return route.fulfill({ response });
  });
  const previewRequested = () => page.waitForRequest(request => request.url().endsWith('/api/tools/call') &&
    request.method() === 'POST' && request.postDataJSON()?.tool === 'workspace.preview');
  const openedPreview = previewRequested();
  await page.goto(`${shell.url}/workspace?app=${id}&tab=code`);
  const files = page.getByRole('region', { name: 'Project files' });
  try {
    await entered.promise;
    await files.getByText('Loading files…').waitFor();
    assert.equal(await page.getByText('No files yet').count(), 0, 'A pane that is still reading must not claim there are no files');
    assert.equal(await page.getByText('Generated files appear here.').count(), 0, 'The empty-pane hint must wait for the read to finish');
    await openedPreview;
    const refreshedPreview = previewRequested();
    await writeFile(join(dirname(target), 'ZLast.js'), 'export {};\n');
    await refreshedPreview;
    assert.equal(sourceReads, 1, 'Preview updates let the first source read finish');
  } finally {
    held.resolve();
  }
  const tree = files.getByRole('tree', { name: 'Project files', exact: true });
  const row = path => tree.getByRole('treeitem', { name: path.split('/').at(-1), exact: true })
    .and(tree.getByTitle(path, { exact: true }));
  const folder = row('src');
  const entry = row('src/App.jsx');
  await folder.waitFor();
  try {
    if (await folder.getAttribute('aria-expanded') === 'false') await folder.click();
    await entry.waitFor();
    assert.equal(await row('src/ZLast.js').count(), 0, 'The first snapshot is visible while the refresh is held');
  } finally {
    releaseRefresh.resolve();
  }
  await row('src/ZLast.js').waitFor();
  await entry.click();
  assert.equal(await page.getByText('Loading files…').count(), 0);
  assert.equal(await entry.getAttribute('title'), 'src/App.jsx');
  assert.equal(await entry.getAttribute('aria-selected'), 'true');
  assert.equal(await entry.getAttribute('aria-level'), '2');
  assert.equal(await folder.getAttribute('aria-expanded'), 'true');
  assert.equal(await tree.locator('[tabindex="0"]').count(), 1);
  await entry.press('ArrowLeft');
  await folder.and(tree.locator(':focus')).waitFor();
  await page.keyboard.press('ArrowLeft');
  await entry.waitFor({ state: 'hidden' });
  assert.equal(await folder.getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('ArrowRight');
  await entry.waitFor();
  // ArrowRight enters the first sorted child. App.jsx precedes the Row and Workspace files.
  await page.keyboard.press('ArrowRight');
  await focused(tree, entry);
  assert.equal(await entry.getAttribute('aria-selected'), 'true');

  const code = page.getByRole('tabpanel', { name: 'Code' });
  const app = code.getByRole('textbox', { name: 'Editor for src/App.jsx' });
  const next = row(longPath);
  assert.equal(await next.getAttribute('title'), longPath);
  await app.fill('// unsaved edit');
  await next.focus();
  await next.and(tree.locator('[tabindex="0"]')).waitFor();
  await next.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'Save or discard your edit before switching files.' }).waitFor();
  assert.equal(await app.inputValue(), '// unsaved edit');
  assert.equal(await entry.getAttribute('aria-selected'), 'true');
  assert.equal(await next.getAttribute('aria-selected'), 'false');
  await code.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await next.scrollIntoViewIfNeeded();
  await next.press('Enter');
  const selected = code.getByRole('textbox', { name: `Editor for ${longPath}` });
  await selected.waitFor();
  assert.equal(await next.getAttribute('aria-selected'), 'true');
  assert.equal(await code.locator('.editor-path').getAttribute('title'), longPath);
  assert.ok(await files.evaluate(node => node.scrollTop > 0 && node.scrollWidth <= node.clientWidth));
  const name = next.locator('.jini-ui-file-tree__label');
  const parent = folder.locator('.jini-ui-file-tree__label');
  assert.equal([await parent.textContent(), await name.textContent()].join('/'), longPath);
  assert.equal(await code.locator('.editor-path').textContent(), longPath);
  for (const label of [name, code.locator('.editor-path')]) {
    assert.ok(await label.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'The full path wraps without clipping');
  }
  const [left, text, panel] = await Promise.all([files.boundingBox(), selected.boundingBox(), code.boundingBox()]);
  assert.ok(panel.x >= 0 && panel.x + panel.width <= page.viewportSize().width, 'Both columns fit the narrow window');
  assert.ok(left.x + left.width <= text.x && text.width > 80 && text.height > 100 && text.x + text.width <= panel.x + panel.width + 1);
});

// The file list can refresh between two React steps of a key press. Focus must still reach the row the key moved to.
test('An arrow key moves focus even while the file list is refreshing', { timeout: 90_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-tree-refresh-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unseal(data);
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const response = await fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Refreshing Files', platform: 'react' } }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  await mkdir(join(data, id, 'files', 'src'), { recursive: true });
  await writeFile(join(data, id, 'files', 'src/App.jsx'), 'export default function App() { return <h1>Hello</h1>; }\n');

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  await bindShellSession(page.context(), shell);
  page.setDefaultTimeout(20_000);
  const saved = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool !== 'workspace.save_file') return route.fallback();
    const reply = await route.fetch();
    const workspace = await reply.json();
    // Enough new rows that the browser runs other work before React finishes this refresh.
    for (let i = 0; i < 300; i++) workspace.files[`src/Later${i}.js`] = 'export {};\n';
    saved.resolve();
    await release.promise;
    return route.fulfill({ response: reply, json: workspace });
  });
  await page.goto(`${shell.url}/workspace?app=${id}&tab=code`);
  const tree = page.getByRole('tree', { name: 'Project files', exact: true });
  const folder = tree.getByTitle('src', { exact: true });
  const entry = tree.getByTitle('src/App.jsx', { exact: true });
  await folder.waitFor();
  if (await folder.getAttribute('aria-expanded') === 'false') await folder.click();
  await entry.click();
  const code = page.getByRole('tabpanel', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Editor for src/App.jsx' }).fill('export default function App() { return <h1>Saved</h1>; }\n');
  await code.getByRole('button', { name: 'Save', exact: true }).click();
  await saved.promise;
  await folder.focus();
  await folder.and(tree.locator('[tabindex="0"]')).waitFor();
  const pressed = await tree.evaluateHandle(node => ({ from: new Promise(resolve => {
    const refresh = new MutationObserver(() => {
      refresh.disconnect();
      const row = document.activeElement;
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      resolve(row.getAttribute('data-tree-path'));
    });
    refresh.observe(node, { childList: true });
  }) }));
  release.resolve();
  assert.equal(await pressed.evaluate(({ from }) => from), 'src');
  await focused(tree, entry);
});

test('Code colors keywords and strings in light and dark mode', { timeout: 90_000 }, async t => {
  const { page, call, profile } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Syntax colors fixture', platform: 'react' });
  const folder = join(profile, id, 'files', 'src');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'App.jsx'), 'export default function App() { const text = "hello"; return text; }\n');
  await call('appearance.set', { mode: 'system' });

  const tab = await page('/workspace?app=' + id + '&tab=code');
  tab.on('console', message => {
    if (['warning', 'error'].includes(message.type())) t.diagnostic(message.text());
  });
  const colors = async (scheme, previous) => {
    await tab.emulateMedia({ colorScheme: scheme });
    const handle = await tab.waitForFunction(({ scheme, previous }) => {
      if (document.documentElement.dataset.colorScheme !== scheme) return false;
      const tokens = [...document.querySelectorAll('.source-backdrop .code-viewer .line span[style]')];
      const colors = ['const', '"hello"'].map(text => tokens.find(node => node.textContent?.trim() === text))
        .map(node => node && getComputedStyle(node).color);
      return colors.every(Boolean) && colors[0] !== colors[1] && colors.every((color, i) => color !== previous[i]) && colors;
    }, { scheme, previous }, { timeout: 10_000 }).catch(async error => {
      t.diagnostic(await tab.locator('html').evaluate(node => JSON.stringify({
        scheme: node.dataset.colorScheme, backdrop: node.querySelector('.source-backdrop')?.innerHTML,
      })));
      throw error;
    });
    return handle.jsonValue();
  };
  const light = await colors('light', []);
  const dark = await colors('dark', light);
  t.diagnostic('Keyword and string colors, light ' + light.join(' / ') + ', dark ' + dark.join(' / '));
});
