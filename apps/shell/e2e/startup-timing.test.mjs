import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { chromium } from 'playwright';

const bootChannel = channel('jenzi.startup');
const cliChannel = channel('jenzi.inventory.cli');
const embeddedVite = new URL('../server/embedded-vite.ts', import.meta.url).href;
const realVite = await import(embeddedVite);
let holdVite;
mock.module(embeddedVite, { namedExports: { async startEmbeddedVite(start) {
  if (holdVite && /\bcreateServer\(/.test(String(start))) {
    holdVite.entered.resolve();
    await holdVite.release.promise;
  }
  return realVite.startEmbeddedVite(start);
} } });
const { actionFixture } = await import('./action-fixture.mjs');
const timeout = { timeout: 110_000 };
const gate = () => ({ entered: Promise.withResolvers(), release: Promise.withResolvers() });
const timed = (t, step, ms, budget) => t.diagnostic(step + ': ' + Math.round(ms) + ' ms' +
  (budget === undefined ? '' : (ms > budget ? ' > ' : ' ≤ ') + budget + ' ms provisional'));
function listen(t, source) {
  const events = [];
  const add = entry => events.push(entry);
  source.subscribe(add);
  t.after(() => source.unsubscribe(add));
  return events;
}
async function fixture(t) {
  assert.equal(process.env.JENZI_E2E_REPO_LOCAL, '1');
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot);
  const offline = () => assert.fail('Unexpected provider call');
  return actionFixture(t, { scratchRoot, sandbox: true, shellOptions: {
    providerAdapters: { anthropic: offline, openai: offline, azure: offline, google: offline }, skillFetch: offline,
  } });
}
const last = rows => rows.at(-1);
const shellReady = res => res.ok() && new URL(res.url()).pathname === '/api/ai-providers/settings';

test('Shell ready names the blocking phase', timeout, async t => {
  const events = listen(t, bootChannel);
  const stall = holdVite = gate();
  const pending = fixture(t);
  void pending.catch(stall.entered.reject);
  try {
    await stall.entered.promise;
    assert.deepEqual(last(events) && [last(events).phase, last(events).state], ['vite', 'start'],
      'Shell ready is blocked at Vite but the startup trace does not name it');
  } finally {
    stall.release.resolve();
    holdVite = undefined;
    await pending;
  }
  assert.deepEqual(events.map(({ phase, state }) => [phase, state]),
    [['api', 'start'], ['api', 'end'], ['vite', 'start'], ['vite', 'end']]);
});

test('First paint survives a stalled font', timeout, async t => {
  const events = listen(t, bootChannel);
  const cold = performance.now();
  const f = await fixture(t);
  assert.equal((await fetch(f.url, { signal: AbortSignal.timeout(5000) })).status, 200);
  timed(t, 'cold shell HTTP ready', performance.now() - cold, 5000);
  for (const phase of ['api', 'vite']) {
    const [start, end] = events.filter(event => event.phase === phase);
    if (start && end) timed(t, 'cold ' + phase, end.at - start.at);
  }
  const launch = performance.now();
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  t.after(() => browser.close());
  timed(t, 'Chromium launch', performance.now() - launch);
  const page = await browser.newPage();
  const font = gate();
  const outside = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === f.url) return route.continue();
    if (url.hostname === 'fonts.googleapis.com' && route.request().resourceType() === 'stylesheet') {
      font.entered.resolve();
      await font.release.promise;
      return route.fulfill({ contentType: 'text/css', body: '' });
    }
    outside.push(url.origin);
    return route.abort();
  });
  const navigation = page.goto(f.url, { waitUntil: 'commit' });
  try {
    await navigation;
    await Promise.race([font.entered.promise, page.waitForEvent('close').then(() => assert.fail('Browser closed before the font request'))]);
    await t.test('Visible shell and FCP while the stylesheet is still withheld', async () => {
      await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor({ timeout: 7000 }).catch(() =>
        assert.fail('The held Glide stylesheet prevents the Dashboard from becoming visible'));
      const entry = await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        undefined, { timeout: 7000 });
      timed(t, 'navigation to cold FCP', await entry.jsonValue(), 2500);
    });
  } finally {
    font.release.resolve();
    await navigation.catch(() => {});
  }
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  assert.deepEqual(outside, []);
  await page.goto('about:blank');
  const warm = performance.now();
  await f.restartShell();
  assert.equal((await fetch(f.url, { signal: AbortSignal.timeout(5000) })).status, 200);
  timed(t, 'warm shell HTTP ready', performance.now() - warm, 5000);
  await page.goto(f.url, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  const entry = await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime);
  timed(t, 'navigation to warm FCP', await entry.jsonValue(), 2500);
});

async function stalledVersion(t, f) {
  let hold = gate();
  let calls = 0;
  const listener = createServer(async (req, res) => {
    assert.equal(req.url, '/version');
    calls++;
    const stall = hold;
    stall?.entered.resolve();
    await stall?.release.promise;
    res.end('release');
  });
  await new Promise((resolve, reject) => listener.once('error', reject).listen(5709, '127.0.0.1', resolve));
  t.after(() => {
    hold?.release.resolve();
    listener.closeAllConnections();
    return new Promise(resolve => listener.close(resolve));
  });
  const path = join(f.scratch, 'bin/claude');
  const original = await readFile(path, 'utf8');
  await writeFile(path, original.replace('\n', "\nif (process.argv.includes('--version')) await (await fetch('http://127.0.0.1:5709/version')).text();\n"));
  return { get pending() { return hold.entered.promise; }, release: () => { hold.release.resolve(); hold = undefined; },
    get calls() { return calls; } };
}

const inv = response => response.request().method() === 'POST' && response.request().postDataJSON()?.tool === 'agent.inventory';
const execution = page => page.getByRole('tablist', { name: 'Execution mode' });

test('Settings stays usable during slow inventory / model discovery; inventory names a stalled CLI phase', timeout, async t => {
  const f = await fixture(t);
  const events = listen(t, cliChannel);
  const version = await stalledVersion(t, f);
  const page = await f.page('/settings');
  const modes = execution(page);
  const started = performance.now();
  const settings = page.waitForResponse(shellReady);
  const cold = page.waitForResponse(inv);
  const modelRequests = [];
  page.on('request', request => { if (request.url().endsWith('/api/ai-providers/models')) modelRequests.push(request); });
  await page.getByRole('tab', { name: 'AI agent' }).click();
  await settings;
  await modes.getByRole('tab', { name: /Local CLI/ }).waitFor();
  timed(t, 'Agents settings response and controls', performance.now() - started, 500);
  await version.pending;
  try {
    assert.equal(await modes.getByRole('tab', { name: /BYOK/ }).isEnabled(), true, 'Settings controls must work during a real pending CLI probe');
    await t.test('Inventory names a stalled CLI phase', { todo: 'The shared runtime does not publish per-probe phases' }, () => {
      assert.ok(events.some(({ agent, phase, state }) => agent === 'claude' && phase === 'version' && state === 'start'),
        'A real Claude --version subprocess is blocked but inventory does not name that phase');
    });
    await t.test('Cold inventory renders ready agents before the stalled agent', { todo: 'The host returns a single inventory batch' }, async () => {
      const observed = await Promise.race([
        page.getByText('Codex', { exact: true }).first().waitFor({ timeout: 1400 }).then(() => true, () => false),
        cold.then(() => false),
      ]);
      assert.equal(observed, true, 'The ready Codex row is not visible while the real Claude version probe is in flight');
    });
  } finally { version.release(); }
  assert.ok((await cold).ok());
  await page.getByText('Claude Code', { exact: true }).first().waitFor();
  timed(t, 'cold inventory response and rendered rows', performance.now() - started, 2000);
  const warmStart = performance.now();
  const probes = version.calls;
  const warm = await f.call('agent.inventory', { rescan: false });
  assert.ok(warm.some(row => row.id === 'claude' && row.available));
  timed(t, 'warm inventory response', performance.now() - warmStart, 300);
  assert.equal(version.calls, probes, 'Warm inventory must reuse the version probe');
  const rescan = page.waitForResponse(response => inv(response) && response.request().postDataJSON().input.rescan);
  await page.getByRole('button', { name: /Rescan/ }).first().click();
  assert.ok((await rescan).ok());
  assert.ok(version.calls > probes, 'Rescan uses a new CLI probe without a reload');
  await modes.getByRole('tab', { name: /BYOK/ }).click();
  const save = page.getByRole('button', { name: 'Save key' });
  await save.waitFor();
  assert.equal(modelRequests.length, 0, 'Keyless setup must not request model discovery');
  const models = gate();
  await page.route('**/api/ai-providers/models', async route => {
    await models.release.promise;
    await route.fulfill({ json: { ok: true, models: ['fixture-model-after-wait'] } });
  });
  const discovering = page.waitForRequest(request => request.url().endsWith('/api/ai-providers/models'), { timeout: 15_000 });
  void discovering.catch(() => {});
  const key = page.locator('.jini-byok-card input[autocomplete="new-password"]');
  await key.fill('sk-ant-fixture-no-egress-1234567890');
  const reveal = page.locator('.jini-byok-card .jini-secret-toggle');
  await reveal.press('Enter');
  assert.equal(await key.getAttribute('type'), 'text', 'Keyboard reveal works in the same provider form');
  await reveal.press('Enter');
  await save.click();
  try {
    await discovering;
    assert.equal(await modes.getByRole('tab', { name: /Local CLI/ }).isEnabled(), true);
    assert.equal(await page.getByRole('tab', { name: 'About', exact: true }).isEnabled(), true);
    assert.equal(await page.locator('.jini-byok-model-row input').isVisible(), true, 'The model field remains usable during discovery');
  } finally { models.release.resolve(); }
  const model = page.getByTestId('jini-byok-model-select');
  await model.getByRole('combobox').click();
  await page.getByRole('option', { name: 'fixture-model-after-wait' }).waitFor();
});
