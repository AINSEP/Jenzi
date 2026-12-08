import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { chromium } from 'playwright';
import { pluginArchive } from './fixtures/agent-plugins/archive.mjs';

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
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => {
    hold?.release.resolve();
    listener.closeAllConnections();
    return new Promise(resolve => listener.close(resolve));
  });
  const path = join(f.scratch, 'bin/claude');
  const original = await readFile(path, 'utf8');
  const versionUrl = JSON.stringify('http://127.0.0.1:' + listener.address().port + '/version');
  await writeFile(path, original.replace('\n', `\nif (process.argv.includes('--version')) await (await fetch(${versionUrl})).text();\n`));
  return { arm: () => { hold = gate(); }, async wait(label) {
    let timer;
    try {
      await Promise.race([hold.entered.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ' did not reach the Claude version probe')), 8_000);
      })]);
    } finally { clearTimeout(timer); }
  },
    release: () => { hold.release.resolve(); hold = undefined; },
    get calls() { return calls; } };
}

const inv = response => response.request().method() === 'POST' && response.request().postDataJSON()?.tool === 'agent.inventory';
const execution = page => page.getByRole('tablist', { name: 'Execution mode' });

test('Settings stays usable during slow inventory / model discovery; inventory names a stalled CLI phase', timeout, async t => {
  const f = await fixture(t);
  // Jini has one subprocess slot. Cache Codex through the real inventory before the cold
  // Settings mount, so it is genuinely ready while the newly selected Claude binary holds that slot.
  const claude = join(f.scratch, 'bin/claude');
  await rename(claude, claude + '.parked');
  try {
    const cached = await f.call('agent.inventory', { rescan: false });
    assert.ok(cached.some(row => row.id === 'codex' && row.available));
  } finally { await rename(claude + '.parked', claude); }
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
  await version.wait('Cold Settings');
  try {
    assert.equal(await modes.getByRole('tab', { name: /BYOK/ }).isEnabled(), true, 'Settings controls must work during a real pending CLI probe');
    await t.test('Inventory names a stalled CLI phase', { todo: 'Jini needs to expose native probe phases and scheduler state' }, () => {
      assert.ok(events.some(({ agent, phase, state }) => agent === 'claude' && phase === 'version' && state === 'start'),
        'A real Claude --version subprocess is blocked but inventory does not name that phase');
    });
    await t.test('Cold inventory renders ready agents before the stalled agent', async () => {
      await page.getByText('Codex', { exact: true }).first().waitFor({ timeout: 1400 }).catch(() =>
        assert.fail('The ready Codex row is not visible while the real Claude version probe is in flight'));
      assert.equal(await page.getByText('Claude Code', { exact: true }).first().isVisible(), false);
    });
    await t.test('Inventory traces ready and outstanding engines separately', () => {
      const codex = events.find(({ agent, phase, state }) => agent === 'codex' && phase === 'inventory' && state === 'end');
      assert.ok(codex, 'Inventory does not trace a ready Codex separately from outstanding Claude discovery');
      assert.ok(codex.elapsedMs >= 0);
      const claude = events.filter(({ scanId, agent, phase }) => scanId === codex.scanId && agent === 'claude' && phase === 'inventory');
      assert.deepEqual(claude.map(({ state }) => state), ['queued', 'dispatched']);
      assert.ok(claude[0].at <= claude[1].at);
      assert.deepEqual(Object.keys(codex).sort(), ['agent', 'at', 'elapsedMs', 'phase', 'scanId', 'state']);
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
  version.arm();
  const interrupted = new AbortController();
  const dropped = f.request('agent.inventory', { rescan: true }, 'application/json', interrupted.signal);
  void dropped.catch(() => {});
  try {
    await version.wait('Interrupted scan');
    interrupted.abort();
    await assert.rejects(dropped, { name: 'AbortError' });
  } finally { version.release(); }
  const beforeRescan = version.calls;
  version.arm();
  const rescan = page.waitForResponse(response => inv(response) && response.request().postDataJSON().input.rescan);
  void rescan.catch(() => {});
  try {
    await page.getByRole('button', { name: /Rescan/ }).first().click();
    assert.ok((await rescan).ok());
    await version.wait('Settings Rescan');
    await page.getByText('Claude Code', { exact: true }).first().waitFor({ state: 'hidden', timeout: 3000 });
  } finally { version.release(); }
  assert.ok(version.calls > beforeRescan, 'Rescan uses a new CLI probe without a reload');
  await page.getByText('Claude Code', { exact: true }).first().waitFor();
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

test('Settings reads and saves with thirty enabled add-ons; toggling updates the open list and next run', timeout, async t => {
  const f = await fixture(t);
  const settings = method => fetch(f.url + '/api/ai-providers/settings', {
    ...method, headers: { origin: f.url, 'content-type': 'application/json' },
  });
  async function measure(label, mode) {
    let start = performance.now();
    const loaded = await settings();
    assert.ok(loaded.ok);
    const previous = await loaded.json();
    timed(t, label + ' settings read', performance.now() - start);
    const next = { ...previous, mode };
    start = performance.now();
    const saved = await settings({ method: 'POST', body: JSON.stringify({ next, previous }) });
    assert.ok(saved.ok, await saved.text());
    timed(t, label + ' settings save', performance.now() - start);
    assert.equal((await (await settings()).json()).mode, mode);
  }
  await measure('baseline', 'byok');
  const addonIds = Array.from({ length: 30 }, (_, i) => 'timing-addon-' + i);
  for (const id of addonIds) {
    await f.call('agent_plugins.install', { zipBase64: (await pluginArchive(id)).toString('base64') });
    await f.call('agent_plugins.enable', { id });
  }
  assert.deepEqual((await f.call('agent_plugins.list', {})).filter(row => addonIds.includes(row.id) && row.enabled).map(row => row.id).sort(),
    [...addonIds].sort());
  await measure('30 enabled add-ons', 'local-cli');
  const toolId = 'agent_plugin_how_jenzi_works';
  async function hasTool() {
    const { results: [result] } = await f.turn([{ toolId: 'search_tools', input: { query: toolId } }]);
    assert.ok(!result.isError);
    const hits = JSON.parse(result.content[0].text);
    assert.ok(Array.isArray(hits), 'search_tools must return ranked hits');
    return hits.some(hit => hit.id === toolId);
  }
  assert.equal(await hasTool(), true);
  const page = await f.page('/agent-plugins');
  const row = page.getByRole('listitem', { name: 'How Jenzi works', exact: true });
  await row.getByRole('switch', { checked: true }).click();
  await row.getByRole('switch', { checked: false }).waitFor();
  assert.equal(await hasTool(), false, 'Turning off the add-on must revoke the next run’s tool without a restart');
});

test('Starting chat returns a run ID that can reattach without a second submission',
  { ...timeout, todo: 'The streaming reply has no durable client-facing start/attach contract' }, async t => {
  const f = await fixture(t);
  const step = { toolId: 'apps.list', input: {}, read: true, waitForFixture: 'allow-chat-tool' };
  const prompt = 'Fixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url');
  const client = new AbortController();
  const signal = AbortSignal.any([client.signal, AbortSignal.timeout(3000)]);
  const start = performance.now();
  try {
    const response = await f.request('agent.reply', { prompt, threadId: randomUUID(), replyId: randomUUID(),
      selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false }, 'text/event-stream', signal);
    assert.ok(response.ok);
    timed(t, 'chat response headers', performance.now() - start, 500);
    const first = await response.body.getReader().read().then(({ value }) => new TextDecoder().decode(value),
      error => { if (error.name !== 'TimeoutError') throw error; return ''; });
    assert.ok(response.headers.has('x-jenzi-run-id') || /"runId":"[^"]+"/.test(first),
      'The started chat stream has no stable run ID to reattach after client timeout');
  } finally {
    client.abort();
    await writeFile(join(f.scratch, 'allow-chat-tool'), '');
  }
});
