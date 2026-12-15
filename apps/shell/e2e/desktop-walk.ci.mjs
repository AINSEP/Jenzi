import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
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
  const electron = createRequire(import.meta.url)('electron');
  isolated = await sandboxShell(scratch);
  // Only the display, fixture home, fake discovery CLIs and reviewed guide checkout reach the child.
  const keys = ['DISPLAY', 'XAUTHORITY', 'HOME', 'PATH', 'TMPDIR', 'SHELL', 'AGENT_RUNTIME_HOME',
    'AGENT_RUNTIME_RESOURCE_ROOT', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'JENZI_AGENT_PLUGINS_DIR'];
  const env = Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  desktop = launchDesktop(scratch, { command: electron, args: [fileURLToPath(new URL('../desktop.mjs', import.meta.url)), '--force-device-scale-factor=1'],
    env: { ...env, JENZI_PORT_RANGE: '5740-5749' }, port, cdp });
  assert.ok((await desktop.waitForStart()).includes(debug));
  browser = await chromium.connectOverCDP(debug, { timeout: 10_000 });
  const [context] = browser.contexts();
  const page = context.pages().find(tab => new URL(tab.url()).origin === origin || tab.url() === 'about:blank');
  assert.ok(page, 'The launched desktop has no owner window');
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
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
  await visit('/apps');
  await page.getByRole('button', { name: 'New app', exact: true }).click();
  const form = page.getByRole('form', { name: 'New app' });
  await form.getByRole('textbox', { name: 'App name' }).fill('Desktop walk');
  await form.getByRole('radio', { name: 'React (web)', exact: true }).check();
  await form.getByRole('button', { name: 'Create app', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/workspace' && url.searchParams.has('app'));
  const id = new URL(page.url()).searchParams.get('app');
  assert.deepEqual((await pageTool(page, 'apps.list', {})).map(app => [app.id, app.name, app.platform]), [[id, 'Desktop walk', 'react']]);
  const call = (tool, input = {}) => pageTool(page, tool, { id, ...input });
  const workbench = page.getByRole('region', { name: 'Workbench' });
  await workbench.getByRole('tab', { name: 'Code', exact: true }).waitFor();
  const boardId = await captureFixture({ page, workbench, call });
  await page.screenshot({ path: join(shots, 'preview.png') });
  await visit('/design?app=' + id);
  await page.waitForURL(url => url.searchParams.get('board') === boardId);
  await page.getByRole('group', { name: 'Design actions' }).waitFor();
  for (const name of ['Source tile', 'Rendered app']) {
    const image = page.getByRole('img', { name, exact: true });
    await image.waitFor();
    await image.evaluate(element => element.decode());
  }
  await page.screenshot({ path: join(shots, 'design.png') });
  await visit('/workspace?app=' + id);
  await workbench.getByRole('tab', { name: 'Diff', exact: true }).click();
  await workbench.getByRole('tabpanel', { name: 'Diff' }).waitFor();
  await captureExpoWeb(page, shots);
  await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  await visit('/settings');
  const settings = page.getByRole('tablist', { name: 'Settings sections' });
  await settings.getByRole('tab', { name: 'About' }).click();
  await settings.getByRole('tab', { name: 'About', selected: true }).waitFor();
  await page.screenshot({ path: join(shots, 'settings.png') });
  for (const [path, heading] of [['/appearance', 'Appearance'], ['/plugins', 'Plugins'], ['/agent-plugins', 'Agent plugins'],
    ['/addons/skills', 'Skills'], ['/addons/integrations', 'Integrations'], ['/observability', 'Observability'], ['/trash', 'Trash']]) {
    await visit(path);
    await page.getByRole('main').getByRole('heading', { name: heading, exact: true }).first().waitFor();
  }
  await visit('/secrets');
  await page.getByRole('main').getByRole('combobox', { name: 'Scope' }).waitFor();
  await visit('/chat');
  await page.getByRole('region', { name: 'Chat', exact: true }).getByRole('button', { name: 'Chats', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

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
  await page.waitForResponse(response => response.ok() && response.url() === origin + '/api/tools/call' &&
    response.request().postDataJSON()?.tool === 'design.preview.poll');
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
  return boardId;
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
  const { id } = await pageTool(page, 'apps.create', { name: 'Phone layout', platform: 'expo' });
  const call = (tool, input = {}) => pageTool(page, tool, { id, ...input });
  const { revision } = await call('workspace.read_source');
  await call('workspace.write_files', { revision, files: {
    'core/hooks.ts': 'export {};',
    'mobile/src/App.tsx': `import {View, Text} from 'react-native';
      export default function App(){ return <View style={{ backgroundColor: '#ff3300', flex: 1 }}><Text>Only mobile</Text></View>; }`,
  } });
  const { id: boardId } = await call('design.board.create', { title: 'Expo web' });
  await page.goto(origin + '/workspace?app=' + id + '&tab=code');
  await page.getByRole('region', { name: 'Workbench' }).getByRole('tabpanel', { name: 'Code' }).waitFor();
  await call('design.preview.capture', { boardId, face: 'phone', name: 'Phone' });
  const { assets } = await call('design.board.open', { boardId });
  assert.deepEqual(assets.map(asset => [asset.name, asset.width, asset.height]), [['Phone', 390, 844]]);
  const png = await readAsset(call, boardId, assets[0].id);
  await assertPixel(page, png, [255, 51, 0, 255]);
  await writeFile(join(shots, 'expo-web-390x844.png'), Buffer.from(png, 'base64'));
}
