import assert from 'node:assert/strict';
import { watchBoundaryErrors } from './fixtures/boundary-errors.mjs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { observeBrowserTool } from './browser-tab.mjs';
import { newCase } from './browser.mjs';
import { checkPortAvailable, launchDesktop } from './desktop-launch.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { unsealDirs } from './sealed-guidance.mjs';
import { pageTool } from './shell-tools.mjs';

const port = 5740;
const cdp = 5741;
const origin = `http://127.0.0.1:${port}`;
const debug = `http://127.0.0.1:${cdp}`;

// This is a separate required Actions job. Fail before looking up the Electron binary on any other host.
test('Electron owner window navigates Jenzi and saves a real Preview capture alongside a reference', { timeout: 180_000 }, async t => {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.platform, 'linux');
  assert.ok(process.env.DISPLAY && process.env.RUNNER_TEMP && process.env.JENZI_DESKTOP_SHOTS);
  await Promise.all([port, cdp].map(checkPortAvailable));
  const scratch = await mkdtemp(join(process.env.RUNNER_TEMP, 'jenzi-desktop-'));
  const shots = process.env.JENZI_DESKTOP_SHOTS;
  let desktop, browser, isolated;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await desktop?.stop(); }
      finally {
        isolated?.restore();
        await unsealDirs({ root: scratch });
        await rm(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
      }
    }
  });
  await mkdir(shots, { recursive: true });
  await mkdir(join(scratch, 'profile'));
  const electron = process.env.JENZI_PACKAGED_EXECUTABLE;
  assert.ok(electron, 'Build Jenzi’s unpacked desktop package before starting the smoke test');
  isolated = await sandboxShell(scratch);
  // Electron hands outside links to xdg-open on Linux. This stand-in records them and opens nothing.
  const openedLinks = join(scratch, 'opened-links.txt');
  await writeFile(join(scratch, 'discovery-bin', 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${openedLinks}'\n`, { mode: 0o700 });
  // Only the display, fixture home and fake discovery CLIs reach the child.
  const keys = ['DISPLAY', 'XAUTHORITY', 'HOME', 'PATH', 'TMPDIR', 'SHELL', 'AGENT_RUNTIME_HOME',
    'AGENT_RUNTIME_RESOURCE_ROOT', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'];
  const env = Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  desktop = launchDesktop(scratch, { command: electron, args: ['--force-device-scale-factor=1'],
    env: { ...env, JENZI_PORT_RANGE: '5740-5749' }, port, cdp });
  assert.ok((await desktop.waitForStart()).includes(debug));
  browser = await chromium.connectOverCDP(debug, { timeout: 10_000 });
  const [context] = browser.contexts();
  // Jenzi can print that it is running before the window commits its first load; until then its URL is empty.
  const owner = () => context.pages().find(tab => URL.parse(tab.url())?.origin === origin || tab.url() === 'about:blank');
  for (let i = 0; i < 100 && !owner(); i++) await sleep(100);
  const page = owner();
  assert.ok(page, 'The launched desktop has no owner window');
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') t.diagnostic(message.text().slice(0, 1500)); });
  await context.route(/^https?:/, route => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort('blockedbyclient'));
  await page.waitForURL(url => url.origin === origin);
  await page.waitForFunction(() => typeof window.jenziPreview?.capture === 'function');
  const nav = page.getByRole('navigation', { name: 'Jenzi navigation' });
  const visit = async path => {
    await nav.locator(`a[href="${path}"]`).click();
    await page.waitForURL(url => url.origin === origin && url.pathname === path.split('?')[0] &&
      (!path.includes('?') || url.searchParams.get('app') === new URL(path, origin).searchParams.get('app')));
    t.diagnostic(`Desktop route ${new URL(page.url()).pathname}`);
  };
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  await page.evaluate(watchBoundaryErrors);
  await visit('/apps');
  await page.getByRole('button', { name: 'New app', exact: true }).click();
  const form = page.getByRole('form', { name: 'New app' });
  await form.getByRole('textbox', { name: 'App name' }).fill('Desktop walk');
  await form.getByRole('radio', { name: 'React (web)', exact: true }).check();
  await form.getByRole('button', { name: 'Create app', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/workspace' && url.searchParams.has('app'));
  const slug = new URL(page.url()).searchParams.get('app');
  const apps = await pageTool(page, 'apps.list', {});
  const { id } = apps.find(app => app.slug === slug);
  assert.deepEqual(apps.map(app => [app.id, app.name, app.platform]), [[id, 'Desktop walk', 'react']]);
  const call = (tool, input = {}) => pageTool(page, tool, { id, ...input });
  const workbench = page.getByRole('region', { name: 'Workbench' });
  await workbench.getByRole('tab', { name: 'Code', exact: true }).waitFor();
  const { boardId, assets } = await captureFixture({ page, workbench, call });
  await page.screenshot({ path: join(shots, 'preview.png') });
  await visit('/design?app=' + slug);
  await page.waitForURL(url => url.searchParams.get('board') === boardId);
  await page.getByRole('group', { name: 'Design actions' }).waitFor();
  await verifyBoardImages({ page, t, shots, id, boardId, assets });
  await visit('/workspace?app=' + slug);
  await verifyCodeLayout({ page, workbench, call, shots });
  await workbench.getByRole('tab', { name: 'Diff', exact: true }).click();
  await workbench.getByRole('tabpanel', { name: 'Diff' }).waitFor();
  const phone = await captureExpoWeb(page, shots);
  await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  await visit('/settings');
  const settings = page.getByRole('tablist', { name: 'Settings sections' });
  await settings.getByRole('tab', { name: 'About' }).click();
  await settings.getByRole('tab', { name: 'About', selected: true }).waitFor();
  await page.screenshot({ path: join(shots, 'settings.png') });
  for (const [path, heading] of [['/appearance', 'Appearance'], ['/plugins', 'Plugins'], ['/agent-plugins', 'Agent plugins'],
    ['/addons/skills', 'Skills'], ['/addons/integrations', 'Integrations'], ['/observability', 'Observability']]) {
    await visit(path);
    await page.getByRole('main').getByRole('heading', { name: heading, exact: true }).first().waitFor();
  }
  await visit('/trash');
  const main = page.getByRole('main');
  // Trash's h1 contains an InfoTip button. Its accessible name includes the coverage explanation.
  const trashTitle = main.getByRole('heading', { level: 1 }).filter({ hasText: /^Trash\b/ });
  await trashTitle.getByRole('button', { name: 'Deleted apps, Design boards and screens can be restored here.', exact: true }).waitFor();
  const empty = main.getByText('The Trash is empty.', { exact: true });
  await empty.waitFor();
  const refreshed = page.waitForResponse(response => response.url() === origin + '/api/tools/call' &&
    response.request().postDataJSON()?.tool === 'trash.list');
  await main.getByRole('button', { name: 'Refresh', exact: true }).click();
  const listing = await refreshed;
  assert.equal(listing.status(), 200);
  assert.deepEqual((await listing.json()).items, []);
  await empty.waitFor();
  await visit('/secrets');
  const token = main.locator('.jenzi-secret-tokens section').filter({ has: page.getByRole('heading', { name: 'GitHub token', exact: true }) });
  await token.locator('summary').click();
  await token.locator('a[target="_blank"]').click();
  await waitForLink(openedLinks, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(new URL(page.url()).pathname, '/secrets', 'An outside link must leave the Jenzi window where it was');
  const scope = main.getByRole('combobox', { name: 'Scope', exact: true });
  await scope.selectOption(id);
  assert.equal(await scope.inputValue(), id);
  await visit('/chat');
  const chat = page.getByRole('region', { name: 'Chat', exact: true });
  await chat.getByRole('button', { name: 'Chats', exact: true }).click();
  await chat.getByTestId('conversation-menu').waitFor();
  assert.deepEqual(errors, []);
  await browserCaptures(t, page, shots, { id, boardId }, phone);
});

async function waitForLink(file, url) {
  let opened = '';
  for (let i = 0; i < 50 && !opened; i++) {
    opened = await readFile(file, 'utf8').catch(() => '');
    if (!opened) await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.equal(opened, url + '\n', 'The desktop window must open an outside link in the system browser');
}

async function verifyCodeLayout({ page, workbench, call, shots }) {
  await workbench.getByRole('tab', { name: 'Code', exact: true }).click();
  const code = workbench.getByRole('tabpanel', { name: 'Code' });
  const files = code.getByRole('region', { name: 'Project files' });
  const { files: source } = await call('workspace.read_source');
  const tree = files.getByRole('tree', { name: 'Project files', exact: true });
  const row = path => tree.getByRole('treeitem', { name: path.split('/').at(-1), exact: true })
    .and(tree.getByTitle(path, { exact: true }));
  // Walk every directory, including the three test folders whose files share one basename.
  const directories = new Set();
  for (const path of Object.keys(source)) {
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth++) directories.add(parts.slice(0, depth).join('/'));
  }
  for (const path of directories) {
    const directory = row(path);
    if (await directory.getAttribute('aria-expanded') === 'false') await directory.click();
    await directory.and(tree.locator('[aria-expanded="true"]')).waitFor();
  }
  for (const folder of ['unit', 'integration', 'e2e']) {
    await row(`__tests__/${folder}/README.md`).waitFor();
  }
  const leaves = await tree.locator('[role="treeitem"][aria-selected]').evaluateAll(nodes =>
    nodes.map(node => ({ path: node.title, name: node.textContent })));
  assert.deepEqual(leaves.map(file => file.path).sort(), Object.keys(source).sort());
  for (const file of leaves) assert.equal(file.name, file.path.split('/').at(-1));
  const path = '__tests__/integration/README.md';
  await row(path).focus();
  await row(path).and(tree.locator('[tabindex="0"]')).waitFor();
  await row(path).press('Enter');
  const editor = code.getByRole('textbox', { name: `Editor for ${path}`, exact: true });
  await editor.waitFor();
  assert.equal(await row(path).getAttribute('aria-selected'), 'true');
  assert.equal(await tree.getByRole('treeitem', { selected: true }).count(), 1);
  assert.equal(await code.locator('.editor-path').textContent(), path);
  assert.equal(await editor.evaluate(node => node.readOnly), true);
  assert.equal(await editor.inputValue(), source[path]);
  assert.match(source[path], /components and services working together/);
  const [panel, left, right, text] = await Promise.all([code, files, code.locator('.editor'), editor].map(node => node.boundingBox()));
  assert.ok(Math.abs(left.x - panel.x) < 1 && left.width > 100, 'Files starts at the left edge');
  assert.ok(Math.abs(left.x + left.width - right.x) < 1 && Math.abs(left.y - right.y) < 1, 'Editor sits beside Files');
  assert.ok(Math.abs(right.x + right.width - panel.x - panel.width) < 1 && right.width > left.width, 'Editor fills the right column');
  assert.ok(text.x >= right.x && text.width > 100 && text.height > 100 && text.y + text.height <= panel.y + panel.height + 1);
  await page.screenshot({ path: join(shots, 'workspace-code.png') });
}

async function captureFixture({ page, workbench, call }) {
  const tile = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ab2255';
    ctx.fillRect(0, 0, 64, 48);
    return canvas.toDataURL('image/png');
  });
  const { revision } = await call('workspace.read_source');
  await call('workspace.write_files', { revision, files: {
    'core/tile.js': `export default '${tile}';`,
    'web/src/main.jsx': `document.body.style.backgroundColor = '#176eac';
      const button = document.createElement('button');
      button.textContent = 'Show second screen';
      button.onclick = () => { document.body.style.backgroundColor = '#228855'; button.textContent = 'Second screen'; };
      document.getElementById('root').append(button);`,
  } });
  const { id: boardId } = await call('design.board.create', { title: 'Desktop comparison' });
  await call('design.image.add', { boardId, name: 'Source tile', path: 'core/tile.js' });
  await workbench.getByRole('tab', { name: 'Preview', exact: true }).click();
  const frame = workbench.getByRole('tabpanel', { name: 'Preview' }).frameLocator('iframe');
  await frame.getByRole('button', { name: 'Show second screen' }).click();
  await frame.getByRole('button', { name: 'Second screen' }).waitFor();
  await call('design.preview.capture', { boardId, name: 'Rendered app' });
  const { assets } = await call('design.board.open', { boardId });
  assert.equal(assets.length, 2);
  const tileAsset = assets.find(asset => asset.name === 'Source tile');
  const capture = assets.find(asset => asset.name === 'Rendered app');
  assert.deepEqual([tileAsset.width, tileAsset.height], [64, 48]);
  assert.ok(capture.width > 150 && capture.height > 100);
  const read = asset => readAsset(call, boardId, asset.id);
  assert.equal(await read(tileAsset), tile.split(',')[1]);
  // Check the stored PNG, not the DOM or a Playwright screenshot. Only the second screen has this colour.
  await assertPixel(page, await read(capture), [34, 136, 85, 255]);
  return { boardId, assets: [tileAsset, capture] };
}

async function verifyBoardImages({ page, t, shots, id, boardId, assets }) {
  const board = page.locator('.design-canvas');
  const image = name => board.getByRole('img', { name, exact: true });
  try {
    // The second reference starts left of the origin. Opening the board should show it without a manual fit.
    for (const asset of assets) {
      const card = image(asset.name);
      await card.waitFor();
      const [src, width, height] = await card.evaluate(async element => {
        await element.decode();
        return [element.currentSrc, element.naturalWidth, element.naturalHeight];
      });
      const url = new URL(src);
      assert.equal(url.origin + url.pathname, origin + '/api/design/asset');
      assert.deepEqual(Object.fromEntries(url.searchParams), { app: id, board: boardId, asset: asset.id });
      assert.deepEqual([width, height], [asset.width, asset.height]);
    }
    // Both card centers must be inside the clipped board and the desktop window at the same time.
    await page.waitForFunction(names => {
      const canvas = document.querySelector('.design-canvas');
      if (!canvas) return false;
      const bounds = canvas.getBoundingClientRect();
      const images = [...canvas.querySelectorAll('img')];
      return names.every(name => {
        const rect = images.find(item => item.alt === name)?.getBoundingClientRect();
        if (!rect?.width || !rect.height) return false;
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        return x > Math.max(0, bounds.left) && x < Math.min(innerWidth, bounds.right)
          && y > Math.max(0, bounds.top) && y < Math.min(innerHeight, bounds.bottom);
      });
    }, assets.map(asset => asset.name));
    await page.screenshot({ path: join(shots, 'design.png') });
    const fittedWidth = await image('Rendered app').evaluate(element => element.getBoundingClientRect().width);
    await board.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await page.waitForFunction(width => {
      const rect = document.querySelector('.design-canvas img[alt="Rendered app"]')?.getBoundingClientRect();
      return rect && rect.width > 0 && rect.width < width;
    }, fittedWidth);
  } catch (error) {
    const mounted = await page.evaluate(() => ({
      viewport: [innerWidth, innerHeight],
      board: document.querySelector('.design-canvas')?.getBoundingClientRect().toJSON(),
      images: [...document.querySelectorAll('.design-canvas img')].map(img => ({
        name: img.alt, size: [img.naturalWidth, img.naturalHeight], rect: img.getBoundingClientRect().toJSON(),
      })),
    })).catch(() => null);
    t.diagnostic(JSON.stringify({ saved: assets.map(({ name, x, y, width, height }) => ({ name, x, y, width, height })), mounted }));
    await page.screenshot({ path: join(shots, 'design-failure.png') }).catch(() => t.diagnostic('Board screenshot unavailable'));
    throw error;
  }
}

async function readAsset(call, boardId, assetId) {
  const { content } = await call('design.image.read', { boardId, assetId });
  return content.find(item => item.type === 'image' && item.mimeType === 'image/png').data;
}

async function assertPixel(page, encoded, expected) {
  const pixel = await page.evaluate(async encoded => {
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(bitmap, Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1, 0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, encoded);
  assert.ok(pixel.every((value, i) => Math.abs(value - expected[i]) <= 4), `Expected ${expected}, got ${pixel}`);
}

// Expo web rendered at phone dimensions. The separate linked-starter job owns Android/iOS bundling.
async function captureExpoWeb(page, shots) {
  const { id, slug } = await pageTool(page, 'apps.create', { name: 'Phone layout', platform: 'expo' });
  const call = (tool, input = {}) => pageTool(page, tool, { id, ...input });
  const { revision } = await call('workspace.read_source');
  await call('workspace.write_files', { revision, files: {
    'core/hooks.ts': 'export {};',
    'mobile/src/App.tsx': `import { View } from 'react-native';
      import Title, { color } from './Title';
      export default function App(){ return <View style={{ backgroundColor: color, flex: 1 }}><Title /></View>; }`,
    'mobile/src/Title.tsx': `export const color = '#0000ff'; export default function Title(){ return null; }`,
    'mobile/src/Title.web.tsx': `import { Host, Text } from '@expo/ui';
      export const color = '#ff3300';
      export default function Title(){ return <Host style={{ height: 40 }}><Text>Only mobile</Text></Host>; }`,
  } });
  const { id: boardId } = await call('design.board.create', { title: 'Expo web' });
  await page.goto(origin + '/workspace?app=' + slug + '&tab=code');
  await page.getByRole('region', { name: 'Workbench' }).getByRole('tabpanel', { name: 'Code' }).waitFor();
  await call('design.preview.capture', { boardId, face: 'phone', name: 'Phone' });
  const { assets } = await call('design.board.open', { boardId });
  assert.deepEqual(assets.map(asset => [asset.name, asset.width, asset.height]), [['Phone', 390, 844]]);
  const png = await readAsset(call, boardId, assets[0].id);
  await assertPixel(page, png, [255, 51, 0, 255]);
  await writeFile(join(shots, 'expo-web-390x844.png'), Buffer.from(png, 'base64'));
  return { id, boardId };
}

// Electron stays on Chat. A separate browser has only the locked /api/ cookie, no preload or launcher headers.
async function browserCaptures(t, owner, shots, web, phone) {
  await pageTool(owner, 'settings.local_access.set', { mode: 'locked' });
  await pageTool(owner, 'settings.local_access.session', {});
  const cookie = (await owner.context().cookies(origin + '/api/tools/call')).find(item => item.name.startsWith('jenzi_session_'));
  assert.ok(cookie?.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/api/');
  for (const kind of ['web', 'phone', 'linked']) {
    await t.test('Cookie browser saves the current ' + kind + ' preview to Design', { timeout: 38_000 }, async subtest => {
      const context = await newCase({ viewport: { width: 1580, height: 1150 } });
      subtest.after(() => context.close());
      await context.addCookies([cookie]);
      await context.route(/^https?:/, route => new URL(route.request().url()).hostname === '127.0.0.1'
        ? route.continue() : route.abort('blockedbyclient'));
      const tab = await context.newPage();
      tab.setDefaultTimeout(12_000);
      const target = kind === 'linked' ? await linkedCanvas(owner) : kind === 'phone' ? phone : web;
      await browserShot(tab, shots, kind, target);
    });
  }
}

async function linkedCanvas(owner) {
  const { id } = await pageTool(owner, 'apps.create', { name: 'Canvas preview', platform: 'linked' });
  const { revision } = await pageTool(owner, 'workspace.read_source', { id });
  await pageTool(owner, 'workspace.write_files', { id, revision, files: {
    'web/src/App.tsx': `export function App() {
      return <button style={{ position:'fixed', inset:0, padding:0, border:0, background:'red' }}
        aria-label="Paint the canvas" onClick={event => {
          const canvas = event.currentTarget.querySelector('canvas')!;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#7038cc'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          event.currentTarget.setAttribute('aria-label', 'Painted');
        }}><canvas width={64} height={64} style={{display:'block',width:'100%',height:'100%'}} /></button>;
    }`,
  } });
  const { id: boardId } = await pageTool(owner, 'design.board.create', { id, title: 'Painted' });
  return { id, boardId };
}

async function browserShot(tab, shots, kind, { id, boardId }) {
  const phone = kind === 'phone';
  const linked = kind === 'linked';
  const call = (tool, input = {}) => pageTool(tab, tool, { id, ...input });
  await tab.goto(origin + '/workspace?app=' + id + '&tab=' + (phone ? 'code' : 'preview'));
  await tab.getByRole('region', { name: 'Workbench' }).waitFor();
  assert.equal(await tab.evaluate(() => Boolean(window.jenziPreview)), false);
  let dimensions = [390, 844];
  if (!phone) {
    const frame = tab.locator(linked ? 'iframe[title="React web preview"]' : 'iframe[title="React app preview"]');
    const button = name => frame.contentFrame().getByRole('button', { name, exact: true });
    await button(linked ? 'Paint the canvas' : 'Show second screen').click();
    await button(linked ? 'Painted' : 'Second screen').waitFor();
    const box = await frame.boundingBox();
    assert.ok(box.width > 150 && box.height > 100);
    dimensions = [Math.round(box.width), Math.round(box.height)];
  }
  const name = 'Browser ' + kind;
  const verifyBrowser = await observeBrowserTool(tab, origin, 'design.preview.capture');
  const [request] = await Promise.all([
    tab.waitForRequest(req => req.url() === origin + '/api/tools/call' && req.method() === 'POST'
      && req.postDataJSON()?.tool === 'design.preview.capture'),
    call('design.preview.capture', { boardId, name, face: phone ? 'phone' : 'web' }),
  ]);
  await verifyBrowser(request);
  const { assets } = await call('design.board.open', { boardId });
  const saved = assets.filter(asset => asset.name === name);
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].width, saved[0].height], dimensions);
  const png = await readAsset(call, boardId, saved[0].id);
  await assertPixel(tab, png, phone ? [255, 51, 0, 255] : linked ? [112, 56, 204, 255] : [34, 136, 85, 255]);
  await writeFile(join(shots, 'browser-' + kind + '.png'), Buffer.from(png, 'base64'));
}
