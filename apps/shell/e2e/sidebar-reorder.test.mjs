import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { chromium } from 'playwright';
import { actionFixture, unseal } from './action-fixture.mjs';

// Vite rejects optimized browser modules beneath ADS-memory. Use the isolated checkout workspace.
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
const ownerApp = fileURLToPath(new URL('../desktop.mjs', import.meta.url));
const storageKey = 'jenzi-sidebar-preferences';
const timeout = 120_000;
const visible = { state: 'visible', timeout: 15_000 };
const shellNav = page => page.getByRole('navigation', { name: 'Jenzi navigation' });
const order = nav => nav.getByRole('tabpanel').getByRole('link').allInnerTexts();
const link = (nav, name) => nav.getByRole('link', { name, exact: true });
const tools = ['sidebar.reorder', 'sidebar.set_visibility'];

async function waitForOrder(nav, names) {
  const page = nav.page();
  await page.waitForFunction(({ names }) => {
    const links = document.querySelectorAll('.jenzi-app-nav-panel a[href]');
    const labels = [...links].filter(a => a.getClientRects().length).map(a => a.textContent.trim());
    return names.every((name, index) => labels[index] === name);
  }, { names }, { timeout: visible.timeout });
  assert.deepEqual((await order(nav)).slice(0, names.length), names);
}

async function pickup(nav, name, red) {
  const row = link(nav, name);
  await row.focus();
  await row.press('Space');
  assert.equal(await nav.locator('[data-part="root"][data-dragging="item"]').count(), 1, red);
  // The announcement shows that the rows are measured, but not that the sensor hears keys yet:
  // dnd-kit adds its document listener in a zero-delay timer, which can run after this renders.
  await announcement(nav, new RegExp(`(?:Picked up ${name}\\.|${name} is over ${name}\\.)`));
  // Timers with the same delay run in order, so one queued now runs after the sensor's.
  await row.page().evaluate(() => new Promise(resolve => setTimeout(resolve)));
  return row;
}

async function announcement(nav, text) {
  const regions = nav.locator('[aria-live]');
  try {
    await regions.filter({ hasText: text }).first().waitFor({ state: 'attached', timeout: visible.timeout });
  } catch (error) {
    throw new Error(`Expected sidebar announcement ${text}, got ${JSON.stringify(await regions.allTextContents())}`, { cause: error });
  }
}

async function moveUp(nav, name, above, red) {
  await pickup(nav, name, red);
  await nav.page().keyboard.press('ArrowUp');
  await announcement(nav, `${name} is over ${above}.`);
  await nav.page().keyboard.press('Space');
}

async function movedPrefs(page, itemId) {
  await page.waitForFunction(async ({ key, itemId }) => {
    const bridge = window.jenziSidebarPreferences;
    const prefs = bridge ? (await bridge.read())?.prefs : JSON.parse(localStorage.getItem(key));
    return prefs?.order.groups[0]?.items[0] === itemId;
  },
    { key: storageKey, itemId }, { timeout: visible.timeout });
  return readPrefs(page);
}

const readPrefs = page => page.evaluate(async key => {
  if (window.jenziSidebarPreferences) {
    const snapshot = await window.jenziSidebarPreferences.read();
    return snapshot && { version: snapshot.version, ...snapshot.prefs };
  }
  return JSON.parse(localStorage.getItem(key));
}, storageKey);

// Keep every shell/CDP/side listener out of the owner's range. Probe together before handing the
// pair to a fixture. Reuse the pair only for restarting an already isolated profile.
async function reserveRange() {
  for (let attempt = 0; attempt < 25; attempt++) {
    const first = 31_000 + 12 * Math.floor(Math.random() * 800);
    const listeners = [createServer(), createServer()];
    try {
      const results = await Promise.allSettled(listeners.map((listener, index) => new Promise((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(first + index, '127.0.0.1', resolve);
      })));
      if (results.every(result => result.status === 'fulfilled')) return { first, range: `${first}-${first + 11}` };
    } finally {
      await Promise.all(listeners.filter(listener => listener.listening).map(listener => new Promise(resolve => listener.close(resolve))));
    }
  }
  throw new Error('No free loopback range for the isolated sidebar fixture');
}

async function browserFixture(t) {
  const { first, range } = await reserveRange();
  const previous = process.env.JENZI_PORT_RANGE;
  process.env.JENZI_PORT_RANGE = range;
  t.after(() => { if (previous === undefined) delete process.env.JENZI_PORT_RANGE; else process.env.JENZI_PORT_RANGE = previous; });
  return actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { port: first } });
}

async function desktopFixture(t) {
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'electron-'));
  const { first, range } = await reserveRange();
  const shellURL = `http://127.0.0.1:${first}`;
  const cdpURL = `http://127.0.0.1:${first + 1}`;
  let stopCurrent;
  t.after(async () => {
    try { await stopCurrent?.(); } finally {
      await unseal(scratch);
      await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  // Electron owns the native window and the disk profile used to check persistence across restarts.
  async function launch() {
    const flags = process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless', '--no-sandbox', '--disable-gpu'] : [];
    const child = spawn(electron, [ownerApp, ...flags], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, JENZI_PORT: String(first), JENZI_PORT_RANGE: range, JENZI_CDP_PORT: String(first + 1),
      JENZI_ELECTRON_PROFILE: join(scratch, 'profile'), JENZI_SHELL_DATA_DIR: join(scratch, 'workspace'),
    } });
    let log = '', ended = false, spawnError, browser;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk; });
    child.on('error', error => { spawnError = error; });
    const closed = new Promise(resolve => child.once('close', (code, signal) => { ended = true; resolve({ code, signal }); }));
    const signal = name => {
      try { process.kill(-child.pid, name); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    };
    const stop = async (requireCleanExit = false) => {
      let exit;
      try {
        if (!child.pid) return;
        // Let the desktop process quit through app.quit() and flush its Chromium profile.
        // Signalling the whole group can kill the storage process before that flush.
        if (!ended) child.kill('SIGTERM');
        exit = await Promise.race([closed, sleep(10_000, null, { ref: false })]);
        if (!exit) { signal('SIGKILL'); await closed; }
      } finally { await browser?.close(); }
      if (requireCleanExit) assert.deepEqual(exit, { code: 0, signal: null }, `Electron did not shut down cleanly\n${log}`);
    };
    stopCurrent = stop;
    const startLine = `Jenzi desktop is running at ${shellURL}`;
    const deadline = Date.now() + 35_000;
    while (!log.includes(startLine) && !ended && Date.now() < deadline) await sleep(150);
    if (spawnError) throw spawnError;
    assert.ok(log.includes(startLine), `Isolated Electron did not start\n${log}`);
    browser = await chromium.connectOverCDP(cdpURL, { timeout: 10_000 });
    const [page] = browser.contexts()[0].pages();
    assert.ok(page, 'The isolated desktop should have one owner window');
    await page.waitForURL(url => url.origin === shellURL, { timeout: visible.timeout });
    await link(shellNav(page), 'Apps').waitFor(visible);
    async function kill() {
      signal('SIGKILL');
      assert.deepEqual(await closed, { code: null, signal: 'SIGKILL' });
      await browser.close();
    }
    return { page, stop: () => stop(true), kill };
  }
  return { launch, shellURL, preferencesFile: join(scratch, 'profile', 'sidebar-preferences.json') };
}

async function dragAppsAboveDashboard(page, nav) {
  const apps = link(nav, 'Apps');
  const a = await apps.boundingBox();
  const d = await link(nav, 'Dashboard').boundingBox();
  assert.ok(a && d, 'Both links need visible drag geometry');
  await page.mouse.move(a.x + 25, a.y + a.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(d.x + 25, d.y + d.height / 4, { steps: 10 });
    assert.equal(await nav.locator('[data-part="root"][data-dragging="item"]').count(), 1, 'Dragging Apps must pick up the Jenzi sidebar link');
  } finally { await page.mouse.up(); }
}

test('Dragging a Jenzi sidebar link changes only the Jenzi sidebar order', { timeout }, async t => {
  const fixture = await browserFixture(t);
  const app = await fixture.call('apps.create', { name: 'Reorder Fixture', platform: 'react' });
  const page = await fixture.page(`/workspace?app=${app.id}`);
  const nav = shellNav(page);
  const appTab = nav.getByRole('tab', { name: 'Reorder Fixture' });
  const jenziTab = nav.getByRole('tab', { name: 'Jenzi', exact: true });
  await appTab.waitFor(visible);
  assert.equal(await appTab.getAttribute('aria-selected'), 'true');
  const appOrder = await order(nav);
  assert.deepEqual(appOrder, ['Build', 'Design canvas', 'Secrets', 'Media', 'People', 'Content', 'Database', 'App settings']);
  await jenziTab.click();
  await dragAppsAboveDashboard(page, nav);
  await waitForOrder(nav, ['Apps', 'Dashboard']);
  // dnd-kit swallows clicks for 50 ms after a drop, so an immediate tab click can be lost.
  await sleep(100);
  await appTab.click();
  assert.deepEqual(await order(nav), appOrder);
  await jenziTab.click();
  await link(nav, 'Apps').click();
  await page.waitForURL(fixture.url + '/apps');
  assert.equal(await link(nav, 'Apps').getAttribute('aria-current'), 'page');
});

test('Sidebar keyboard pickup and drop reorders, Escape cancels, and Enter still navigates', { timeout }, async t => {
  const fixture = await browserFixture(t);
  const page = await fixture.page('/');
  const nav = shellNav(page);
  await link(nav, 'Apps').waitFor(visible);
  const apps = await pickup(nav, 'Apps', 'Space must pick up the focused Apps link');
  await page.keyboard.press('ArrowUp');
  await announcement(nav, 'Apps is over Dashboard.');
  await page.keyboard.press('Space');
  await waitForOrder(nav, ['Apps', 'Dashboard']);
  await announcement(nav, /(?:Dropped|Moved) Apps\./);
  assert.equal(await apps.evaluate(node => node === document.activeElement), true);
  await pickup(nav, 'Apps');
  await page.keyboard.press('ArrowDown');
  await announcement(nav, 'Apps is over Dashboard.');
  await page.keyboard.press('Escape');
  await announcement(nav, 'Stopped moving Apps.');
  await waitForOrder(nav, ['Apps', 'Dashboard']);
  assert.equal(await apps.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.waitForURL(fixture.url + '/apps');
});

test('Keyboard pickup waits for the sensor to listen when zero-delay timers run late', { timeout }, async t => {
  const fixture = await browserFixture(t);
  const page = await fixture.page('/');
  // A busy window renders the pickup announcement before dnd-kit's zero-delay timer adds its key
  // listener. Hold those timers back, in their own order, so that gap is there on every run.
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => later(callback, delay || 500, ...args);
  });
  await page.reload();
  const nav = shellNav(page);
  await waitForOrder(nav, ['Dashboard', 'Apps']);
  await moveUp(nav, 'Apps', 'Dashboard');
  await waitForOrder(nav, ['Apps', 'Dashboard']);
});

test('Same-profile tabs receive sidebar order and visibility before saving another change', { timeout }, async t => {
  const fixture = await browserFixture(t);
  const pageA = await fixture.page('/');
  const pageB = await pageA.context().newPage();
  await pageB.goto(fixture.url + '/');
  const a = shellNav(pageA);
  const b = shellNav(pageB);
  await waitForOrder(a, ['Dashboard', 'Apps']);
  await waitForOrder(b, ['Dashboard', 'Apps']);
  await link(b, 'Settings').waitFor(visible);

  await pageA.bringToFront();
  await moveUp(a, 'Apps', 'Dashboard');
  await movedPrefs(pageA, 'apps');
  await a.locator('summary', { hasText: 'Sidebar links' }).click();
  await a.getByRole('checkbox', { name: 'Settings', exact: true }).uncheck();
  await pageA.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.hiddenItemIds.includes('settings'),
    storageKey, { timeout: visible.timeout });

  await pageB.bringToFront();
  await waitForOrder(b, ['Apps', 'Dashboard']).catch(cause => {
    throw new Error('Tab B did not receive the Apps reorder before saving its own change', { cause });
  });
  await link(b, 'Settings').waitFor({ state: 'detached', timeout: visible.timeout });
  await b.locator('summary', { hasText: 'Sidebar links' }).click();
  assert.equal(await b.getByRole('checkbox', { name: 'Settings', exact: true }).isChecked(), false);
  await b.getByRole('checkbox', { name: 'Trash', exact: true }).uncheck();

  for (const nav of [a, b]) {
    await link(nav, 'Trash').waitFor({ state: 'detached', timeout: visible.timeout });
    await waitForOrder(nav, ['Apps', 'Dashboard']);
    assert.equal(await link(nav, 'Settings').count(), 0);
  }
  const saved = await movedPrefs(pageB, 'apps');
  assert.deepEqual([...saved.hiddenItemIds].sort(), ['settings', 'trash']);
});

test('A confirmed sidebar reorder survives an immediate desktop hard kill', { timeout }, async t => {
  const fixture = await desktopFixture(t);
  const first = await fixture.launch();
  const nav = shellNav(first.page);
  await waitForOrder(nav, ['Dashboard', 'Apps']);
  await moveUp(nav, 'Apps', 'Dashboard');
  // The visible position confirms the preference. The drag announcement describes the gesture.
  await first.page.waitForFunction(() => {
    const firstLink = document.querySelector('.jenzi-app-nav-panel a[href]');
    return firstLink?.textContent.trim() === 'Apps' && !document.querySelector('.jenzi-app-nav-panel [data-dragging]');
  }, undefined, { timeout: visible.timeout });
  await first.kill();

  const second = await fixture.launch();
  await waitForOrder(shellNav(second.page), ['Apps', 'Dashboard']);
});

test('A failed durable write leaves the desktop sidebar order unchanged', { timeout }, async t => {
  const fixture = await desktopFixture(t);
  const { page } = await fixture.launch();
  await page.addInitScript(() => {
    window.sidebarCommands = new Map();
    Object.defineProperty(document, 'modelContext', { value: { registerTool(tool, { signal }) {
      window.sidebarCommands.set(tool.name, tool.execute);
      signal.addEventListener('abort', () => window.sidebarCommands.delete(tool.name), { once: true });
    } } });
  });
  await page.reload();
  const nav = shellNav(page);
  await waitForOrder(nav, ['Dashboard', 'Apps']);
  await page.waitForFunction(() => window.sidebarCommands.has('sidebar.reorder'));
  // A directory at the destination prevents an atomic file replacement.
  await mkdir(fixture.preferencesFile);
  const result = await page.evaluate(() => window.sidebarCommands.get('sidebar.reorder')({ itemId: 'apps', index: 0 }));
  assert.deepEqual(result, { saved: false });
  await nav.getByRole('alert').filter({ hasText: 'Could not save sidebar preferences.' }).waitFor(visible);
  assert.deepEqual((await order(nav)).slice(0, 2), ['Dashboard', 'Apps']);
});

test('Migrated hidden links and reordered rows survive a full restart in the same profile', { timeout }, async t => {
  const fixture = await desktopFixture(t);
  const first = await fixture.launch();
  await first.page.evaluate(() => localStorage.setItem('jenzi-sidebar-hidden', JSON.stringify(['trash'])));
  await first.page.reload();
  const nav = shellNav(first.page);
  await link(nav, 'Apps').waitFor(visible);
  // Apps is also visible in the default render while the desktop migration is in flight.
  await link(nav, 'Trash').waitFor({ state: 'detached', timeout: visible.timeout });
  assert.equal(await link(nav, 'Trash').count(), 0, 'The legacy hidden link must be migrated');
  assert.deepEqual((await readPrefs(first.page)).hiddenItemIds, ['trash'], 'Migration must save the hidden link to the desktop profile');
  await moveUp(nav, 'Apps', 'Dashboard', 'Reordered rows cannot be saved without sortable pickup');
  const prefs = await movedPrefs(first.page, 'apps');
  assert.equal(prefs.version, 1);
  assert.deepEqual(prefs.hiddenItemIds, ['trash']);
  assert.equal(prefs.order.groups.find(group => group.id === 'administration').items.at(-1), 'trash');
  await first.stop();
  const second = await fixture.launch();
  const restored = shellNav(second.page);
  await waitForOrder(restored, ['Apps', 'Dashboard']);
  assert.equal(await link(restored, 'Trash').count(), 0);
  await second.page.goto(fixture.shellURL + '/trash');
  // The Trash heading includes a Jini info button in its accessible name.
  await second.page.getByRole('main').getByRole('heading', { level: 1, name: /^Trash\b/ }).waitFor(visible);
  await link(restored, 'Trash').waitFor({ state: 'detached', timeout: visible.timeout });
  assert.equal(await link(restored, 'Trash').count(), 0, 'Opening the direct route must not reveal its hidden link');
});

test('Reset sidebar links restores defaults after relaunch and leaves rail collapse alone', { timeout }, async t => {
  const fixture = await desktopFixture(t);
  const { page, stop } = await fixture.launch();
  const nav = shellNav(page);
  await page.evaluate(() => localStorage.setItem('jenzi-sidebar-hidden', JSON.stringify(['trash'])));
  await page.reload();
  await link(nav, 'Apps').waitFor(visible);
  const disclosure = nav.locator('summary', { hasText: 'Sidebar links' });
  await disclosure.click();
  const reset = nav.getByRole('button', { name: 'Reset sidebar links', exact: true });
  assert.equal(await reset.count(), 1, 'Reset sidebar links must be available in the disclosure');
  await disclosure.click();
  await moveUp(nav, 'Apps', 'Dashboard');
  await movedPrefs(page, 'apps');
  const collapse = nav.getByRole('button', { name: 'Collapse sidebar', exact: true });
  await collapse.click();
  await nav.getByRole('button', { name: 'Expand sidebar', exact: true }).click();
  await disclosure.click();
  // Desktop shows a change only after its durable write is acknowledged. uncheck() reads the
  // box right after the click, so click, wait for the saved result, then check the box.
  const settings = nav.getByRole('checkbox', { name: 'Settings', exact: true });
  assert.equal(await settings.isChecked(), true);
  await settings.click();
  await link(nav, 'Settings').waitFor({ state: 'detached', timeout: visible.timeout });
  assert.equal(await settings.isChecked(), false);
  const rail = () => page.evaluate(() => localStorage.getItem('jenzi-shell-sidebar'));
  const railBefore = await rail();
  assert.equal(railBefore, '0', 'The expanded rail preference must be explicitly saved');
  await reset.click();
  await waitForOrder(nav, ['Dashboard', 'Apps']);
  assert.equal(await rail(), railBefore, 'Reset must not rewrite the independent rail preference');
  await link(nav, 'Trash').waitFor(visible);
  await link(nav, 'Settings').waitFor(visible);
  assert.deepEqual((await readPrefs(page)).hiddenItemIds, []);
  await disclosure.click();
  await collapse.click();
  await stop();
  const second = await fixture.launch();
  const restored = shellNav(second.page);
  await restored.getByRole('button', { name: 'Expand sidebar', exact: true }).click();
  await waitForOrder(restored, ['Dashboard', 'Apps']);
  await link(restored, 'Trash').waitFor(visible);
  await link(restored, 'Settings').waitFor(visible);
});

test('Sidebar registry commands and drag share saved preferences, with no stale registrations', { timeout }, async t => {
  const fixture = await browserFixture(t);
  const page = await fixture.page('/');
  await page.addInitScript(() => {
    const registrations = new Map();
    const events = [];
    Object.defineProperty(document, 'modelContext', { value: { registerTool(tool, { signal }) {
      assertAbsent(tool.name);
      registrations.set(tool.name, tool.execute);
      events.push(['register', tool.name]);
      signal.addEventListener('abort', () => { registrations.delete(tool.name); events.push(['abort', tool.name]); }, { once: true });
    } } });
    function assertAbsent(name) { if (registrations.has(name)) throw new Error(`Duplicate registration: ${name}`); }
    window.sidebarFixture = { registrations, events };
  });
  // Capture the real React root so cleanup can be observed without leaving the document/registry.
  await page.route('**/src/app/main.tsx', async route => {
    const response = await route.fetch();
    const original = await response.text();
    assert.match(original, /mountRecoveringRenderer\(\{/);
    await route.fulfill({ response, body: original.replace('mountRecoveringRenderer({', 'window.sidebarFixture.mount = mountRecoveringRenderer({') });
  });
  await page.reload();
  const nav = shellNav(page);
  await link(nav, 'Apps').waitFor(visible);
  const names = () => page.evaluate(() => [...window.sidebarFixture.registrations.keys()]);
  assert.deepEqual(await names(), tools, 'The owner sidebar must register both WebMCP commands');
  const invoke = (name, input) => page.evaluate(({ name, input }) => window.sidebarFixture.registrations.get(name)(input), { name, input });
  assert.deepEqual(await invoke(tools[0], { itemId: 'apps', index: 0 }), { saved: true });
  assert.deepEqual(await invoke(tools[1], { itemId: 'trash', visible: false }), { saved: true });
  await waitForOrder(nav, ['Apps', 'Dashboard']);
  const before = await movedPrefs(page, 'apps');
  assert.deepEqual(before.hiddenItemIds, ['trash']);
  assert.equal(await link(nav, 'Trash').count(), 0);
  await assert.rejects(invoke(tools[0], { itemId: 'not-a-sidebar-item', index: 0 }));
  await assert.rejects(invoke(tools[1], { itemId: 'trash', visible: 'yes' }));
  assert.deepEqual(await readPrefs(page), before);
  await moveUp(nav, 'Dashboard', 'Apps');
  await waitForOrder(nav, ['Dashboard', 'Apps']);
  const after = await movedPrefs(page, 'dashboard');
  assert.deepEqual(after.hiddenItemIds, ['trash']);
  const cleanup = await page.evaluate(async () => {
    const fixture = window.sidebarFixture;
    const stale = fixture.registrations.get('sidebar.reorder');
    fixture.mount.root.unmount();
    const unavailable = await stale({ itemId: 'apps', index: 0 }).then(() => false, () => true);
    return { names: [...fixture.registrations.keys()], aborted: fixture.events.filter(([kind]) => kind === 'abort').map(([, name]) => name), unavailable };
  });
  assert.deepEqual(cleanup.names, []);
  assert.ok(tools.every(name => cleanup.aborted.includes(name)));
  assert.equal(cleanup.unavailable, true);
  assert.deepEqual(await readPrefs(page), after);
});
