import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { AGENT_DEFS } from '@jini-ai/agent-runtime';
import { decodeSseFrames } from '@jini-ai/agent-runtime/providers/sse-decode';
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
const requireChat = createRequire(new URL('../../../features/chat/package.json', import.meta.url));
const chatStore = pathToFileURL(requireChat.resolve('@jini-ai/chat/store/runtime')).href;
const realChatStore = await import(chatStore);
let holdCompaction;
mock.module(chatStore, { exports: { ...realChatStore, createChatMaintenanceForKernel(required, options) {
  const maintenance = realChatStore.createChatMaintenanceForKernel(required, options);
  const stall = holdCompaction;
  if (!stall) return maintenance;
  return { ...maintenance, async compactFinishedRuns(_input, { signal } = {}) {
    stall.entered.resolve(signal);
    await stall.release.promise;
    // The current row still needs its database after shutdown signals it to stop.
    await required.kernel.run(db => db.selectFrom('ai_chat_messages').select('id').limit(1).execute());
    stall.finished = true;
  } };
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
async function fixture(t, options = {}) {
  assert.equal(process.env.JENZI_E2E_REPO_LOCAL, '1');
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot);
  const offline = () => assert.fail('Unexpected provider call');
  return actionFixture(t, { scratchRoot, sandbox: true, ...options, shellOptions: {
    providerAdapters: { anthropic: offline, openai: offline, azure: offline, google: offline }, skillFetch: offline,
    ...options.shellOptions,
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

test('Shell startup leaves chat compaction in the background and shutdown drains its current row', timeout, async t => {
  const stall = holdCompaction = { ...gate(), finished: false };
  const pending = actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  let closing;
  try {
    assert.equal(await Promise.race([pending.then(() => 'ready'), stall.entered.promise.then(() => 'compacting')]),
      'ready', 'Shell readiness must not wait for chat history compaction');
    const f = await pending;
    const signal = await stall.entered.promise;
    assert.ok(signal instanceof AbortSignal);
    assert.equal((await f.call('chat.behavior.get', {})).historyCompaction, true);
    const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    holdCompaction = undefined;
    closing = f.restartShell();
    await Promise.race([aborted, closing.then(() => assert.fail('Shell closed without aborting compaction'))]);
    assert.equal(stall.finished, false, 'The current row is still in progress at abort');
  } finally {
    holdCompaction = undefined;
    stall.release.resolve();
    await pending;
    await closing;
  }
  assert.equal(stall.finished, true, 'The current row must finish before its database is closed');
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
  await bindShellSession(page.context(), f);
  const font = gate();
  const outside = [];
  // Glide's Inter Tight is self-hosted. Hold its files to prove first paint never waits for them.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === f.url && url.pathname.endsWith('.woff2')) {
      font.entered.resolve();
      await font.release.promise;
      return route.fallback();
    }
    if (url.origin === f.url) return route.fallback();
    outside.push(url.origin);
    return route.abort();
  });
  const navigation = page.goto(f.url, { waitUntil: 'commit' });
  try {
    await navigation;
    await Promise.race([font.entered.promise, page.waitForEvent('close').then(() => assert.fail('Browser closed before the font request'))]);
    await t.test('Visible shell and FCP while the font file is still withheld', async () => {
      await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor({ timeout: 7000 }).catch(() =>
        assert.fail('The held Glide font prevents the Dashboard from becoming visible'));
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
  const codexName = AGENT_DEFS.find(row => row.id === 'codex').name;
  const claudeName = AGENT_DEFS.find(row => row.id === 'claude').name;
  // Jini has one subprocess slot. Cache Codex through the real inventory before the cold
  // Settings mount, so it is genuinely ready while the newly selected Claude binary holds that slot.
  const claude = join(f.scratch, 'bin/claude');
  await rename(claude, claude + '.parked');
  try {
    const cached = await f.call('agent.inventory', { rescan: false });
    assert.ok(cached.some(row => row.id === 'codex' && row.available && row.name === codexName));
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
    assert.equal(await modes.getByRole('tab', { name: /API key/ }).isEnabled(), true, 'Settings controls must work during a real pending CLI probe');
    await t.test('Inventory names a stalled CLI phase', () => {
      assert.ok(events.some(({ agent, phase, state }) => agent === 'claude' && phase === 'version' && state === 'start'),
        'A real Claude --version subprocess is blocked but inventory does not name that phase');
    });
    await t.test('Cold inventory renders ready agents before the stalled agent', async () => {
      const ready = page.getByTestId('jini-agent-select-codex');
      await ready.getByText(codexName, { exact: true }).waitFor({ timeout: 1400 }).catch(() =>
        assert.fail('The ready Codex row is not visible while the real Claude version probe is in flight'));
      assert.equal(await ready.isEnabled(), true);
      assert.equal(await page.getByText(claudeName, { exact: true }).first().isVisible(), false);
      assert.equal(await page.getByTestId('jini-agent-select-claude').count(), 0);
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
  await page.getByTestId('jini-agent-select-claude').getByText(claudeName, { exact: true }).waitFor();
  const claudeVersion = events.filter(({ agent, phase }) => agent === 'claude' && phase === 'version');
  assert.deepEqual(claudeVersion.map(({ state }) => state), ['start', 'end']);
  assert.equal(claudeVersion[0].scanId, claudeVersion[1].scanId);
  timed(t, 'cold inventory response and rendered rows', performance.now() - started, 2000);
  const warmStart = performance.now();
  const probes = version.calls;
  const warm = await f.call('agent.inventory', { rescan: false });
  assert.ok(warm.some(row => row.id === 'claude' && row.available && row.name === claudeName));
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
    await page.locator('.jini-local-cli-scope', { hasText: 'Still scanning for local CLIs…' }).waitFor({ timeout: 1400 });
    await page.getByText(claudeName, { exact: true }).first().waitFor({ state: 'hidden', timeout: 3000 });
    assert.equal(await page.getByTestId('jini-agent-select-claude').count(), 0,
      'A stale Claude card cannot be selected while the new probe is blocked');
  } finally { version.release(); }
  assert.ok(version.calls > beforeRescan, 'Rescan uses a new CLI probe without a reload');
  await page.getByText(claudeName, { exact: true }).first().waitFor();
  await page.getByTestId('jini-agent-select-claude').waitFor();
  await modes.getByRole('tab', { name: /API key/ }).click();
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

test('The desktop scans the local CLIs at start, so the Dashboard chat never waits on a cold scan', timeout, async t => {
  // Owner 12-14: "Loading available CLIs" sat on the Dashboard chat. Nothing scanned until the browser asked, so the first
  // paint paid for every CLI probe, one after another. The desktop opts in to scanning while the shell boots.
  const events = listen(t, cliChannel);
  const f = await fixture(t, { shellOptions: { warmCliInventory: true } });
  const deadline = Date.now() + 20_000;
  const scanned = () => events.some(({ agent, phase, state }) => agent === 'claude' && phase === 'inventory' && state === 'end');
  while (!scanned() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(scanned(), 'No browser asked for the CLI inventory, yet nothing scanned Claude while the shell was starting');
  const warm = performance.now();
  const rows = await f.call('agent.inventory', { rescan: false });
  assert.ok(rows.some(row => row.id === 'claude' && row.available));
  timed(t, 'first inventory request after a boot scan', performance.now() - warm, 300);
});

test('Settings reads and saves with thirty enabled add-ons; toggling updates the open list and next run', timeout, async t => {
  const f = await fixture(t);
  const settings = method => fetch(f.url + '/api/ai-providers/settings', {
    ...method, headers: { ...f.sessionHeaders(), origin: f.url, 'content-type': 'application/json' },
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

async function heldReply(t, options) {
  const f = await fixture(t, options);
  const { id: threadId } = await f.call('chat.create', {});
  const target = randomUUID();
  const step = { target, toolId: 'apps.list', input: {}, read: true, waitForFixture: 'allow-chat-tool' };
  const prompt = 'Fixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url');
  const release = () => writeFile(join(f.scratch, step.waitForFixture), '');
  const bounded = AbortSignal.timeout(8000);
  return { ...f, target, release, input: { prompt, message: prompt, threadId, replyId: randomUUID(),
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false },
    start: (input, signal = bounded) => f.request('agent.reply.start', input, 'application/json', signal),
    async *follow(runId, { after = 0, signal = AbortSignal.timeout(10_000), thread = threadId } = {}) {
      const response = await f.request('agent.reply.follow', { runId, threadId: thread, after }, 'text/event-stream', signal);
      assert.equal(response.status, 200, 'An accepted reply must have an attachable SSE stream');
      for await (const { id, event, data } of decodeSseFrames({ source: response.body })) {
        yield { seq: Number(id), event, data: JSON.parse(data) };
      }
    },
  };
}
async function drain(stream) {
  const frames = [];
  for await (const frame of stream) frames.push(frame);
  return frames;
}
const terminal = frames => frames.filter(({ event }) => event === 'end');
const actualCalls = async f => (await f.log()).filter(row => row.target === f.target && row.toolId === 'apps.list');

test('Starting chat returns a run ID that can reattach without a second submission', timeout, async t => {
  const f = await heldReply(t);
  try {
    const response = await f.start(f.input);
    assert.equal(response.status, 202, 'Start must return 202 and a stable receipt before the held tool is released');
    const { runId } = await response.json();
    assert.match(runId, /^[0-9a-f-]{36}$/);
    assert.equal((await actualCalls(f)).length, 0);
    const client = new AbortController();
    const stream = f.follow(runId, { signal: AbortSignal.any([client.signal, AbortSignal.timeout(8000)]) });
    const first = await stream.next();
    assert.ok(first.value?.seq > 0, 'First attachment must receive a sequenced checkpoint');
    client.abort();
    await stream.return().catch(error => assert.equal(error.name, 'AbortError'));
    await f.release();
    const replay = await drain(f.follow(runId, { after: first.value.seq }));
    assert.ok(replay.every(({ seq }) => seq > first.value.seq), 'Follow must replay only unseen checkpoints');
    assert.equal(terminal(replay).length, 1);
    assert.equal(terminal(replay)[0].data.status, 'succeeded');
    assert.equal((await actualCalls(f)).length, 1);
  } finally { await f.release(); }
});

test('Lost start receipt resolves by reply ID', timeout, async t => {
  const f = await heldReply(t);
  try {
    // Let the server receive the request, but never hand its response body to the caller.
    await (await f.start(f.input)).body.cancel();
    const { threadId, replyId } = f.input;
    const response = await f.request('agent.reply.status', { threadId, replyId });
    assert.equal(response.status, 200, 'A lost start receipt must be recoverable by scoped reply ID');
    const { runId } = await response.json();
    assert.ok(runId);
    assert.equal((await (await f.start(f.input)).json()).runId, runId);
    assert.equal((await f.start({ ...f.input, prompt: f.input.prompt + ' changed' })).status, 409);
    await f.release();
    assert.equal(terminal(await drain(f.follow(runId)))[0].data.status, 'succeeded');
    assert.equal((await (await f.start(f.input)).json()).runId, runId);
    assert.equal((await actualCalls(f)).length, 1);
  } finally { await f.release(); }
});

test('Reloaded in-flight reply reconnects without canceling', timeout, async t => {
  const f = await heldReply(t, { selectFixtureModel: true });
  const cli = join(f.scratch, 'bin/claude');
  const original = await readFile(cli, 'utf8');
  await writeFile(cli, original.replace('if (scripted || repairSteps) {', `if (scripted) emit({
    type: 'assistant', session_id: session, message: { content: [{ type: 'text', text: 'Partial held reply.' }] },
  });
if (scripted || repairSteps) {`));
  const page = await f.page();
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  const composer = dock.locator('textarea.jini-composer-input');
  const requests = [];
  page.on('request', request => {
    const tool = request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool;
    if (tool === 'agent.reply.start' || tool === 'agent.reply.follow' || tool === 'agent.reply') requests.push(request.postDataJSON());
  });
  try {
    await composer.fill(f.input.prompt);
    await dock.getByRole('button', { name: 'Send', exact: true }).click();
    await dock.getByText('Partial held reply.', { exact: true }).waitFor({ timeout: 8000 });
    assert.equal(requests[0]?.tool, 'agent.reply.start', 'The dock must use a durable start so an in-flight reply can survive reload');
    await composer.fill('Keep this unsent draft');
    await page.reload();
    await dock.getByText('Partial held reply.', { exact: true }).waitFor({ timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('textarea.jini-composer-input')?.value === 'Keep this unsent draft');
    assert.equal(await dock.getByText('Partial held reply.', { exact: true }).count(), 1);
    assert.ok(requests.filter(({ tool }) => tool === 'agent.reply.follow').at(-1)?.input.after > 0);
    // Complete while disconnected, then restore the authoritative result.
    await page.goto('about:blank');
    await f.release();
    const { threadId, replyId } = requests[0].input;
    const { runId } = await (await f.request('agent.reply.status', { threadId, replyId })).json();
    assert.equal(terminal(await drain(f.follow(runId, { thread: threadId })))[0].data.status, 'succeeded');
    await page.goto(f.url + '/agent-chat');
    await dock.getByText('Fixture engine replied.', { exact: false }).waitFor({ timeout: 8000 });
    assert.equal(await composer.inputValue(), 'Keep this unsent draft');
    assert.equal(requests.filter(({ tool }) => tool === 'agent.reply.start' || tool === 'agent.reply').length, 1);
    assert.equal((await actualCalls(f)).length, 1);
  } finally { await f.release(); }
});

test('Stop cancels the run, disconnect only detaches', timeout, async t => {
  const f = await heldReply(t);
  try {
    const response = await f.start(f.input);
    assert.equal(response.status, 202, 'Stop needs a run owned by the shell, not by the follower connection');
    const { runId } = await response.json();
    const follower = new AbortController();
    const stream = f.follow(runId, { signal: AbortSignal.any([follower.signal, AbortSignal.timeout(8000)]) });
    assert.equal((await stream.next()).done, false);
    follower.abort();
    await stream.return().catch(error => assert.equal(error.name, 'AbortError'));
    const { threadId } = f.input;
    const before = await f.call('agent.reply.status', { runId, threadId });
    assert.ok(['queued', 'running'].includes(before.status), 'Closing a follower must not cancel the run');
    await f.call('agent.reply.stop', { runId, threadId });
    assert.equal(terminal(await drain(f.follow(runId)))[0].data.status, 'canceled');
    await f.restartShell();
    const messages = await f.call('chat.messages', { id: f.input.threadId });
    const saved = messages.find(message => message.id === f.input.replyId);
    assert.equal(saved?.runId, runId);
    assert.equal(saved?.runStatus, 'canceled');
    assert.equal((await actualCalls(f)).length, 0);
  } finally { await f.release(); }
});
