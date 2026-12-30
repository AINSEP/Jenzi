import { pageTool } from './shell-tools.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { providerTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { META_TOOLS } from '@jini-ai/mcp';
import { chromium } from 'playwright';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { actionFixture, toolOutput, unseal } from './action-fixture.mjs';
import { sandboxShell, useFixturePorts } from './sandbox-shell.mjs';
import { browserTab } from './browser-tab.mjs';
import { readQr } from './phone-preview.mjs';

const toolId = 'diagnostics.memory.get';
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const options = { scratchRoot, sandbox: true };
const metrics = { memoryBytes: 150_000_000, memoryMetric: 'rss', cpuPercent: null, memoryWarning: false, cpuWarning: false };
const snapshot = { status: 'available', sampleId: 7, sampledAt: 1_800_000_000_000, approximate: true, sharedPreviewIds: [],
  total: metrics, groups: [{ appId: null, status: 'available', canStop: false, ...metrics,
    processes: [{ pid: 100, ppid: 1, role: 'main', memoryBytes: metrics.memoryBytes, memoryMetric: 'rss', cpuPercent: null, cpuWarning: false }] }] };

const frames = items => new Response(items.map(data => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`).join(''), {
  headers: { 'Content-Type': 'text/event-stream' },
});

async function selectHosted(fixture) {
  const { url } = fixture;
  const headers = { ...fixture.sessionHeaders(), origin: url, 'content-type': 'application/json' };
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const credential = await fetch(url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-memory' }) });
  assert.equal(credential.status, 200, await credential.text());
  const settings = url + '/api/ai-providers/settings';
  const local = await (await fetch(settings, { headers })).json();
  const hosted = { ...local, mode: 'byok', byok: { ...provider, model: 'fixture-model', apiKey: '' } };
  const select = async (next, previous) => {
    const response = await fetch(settings, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
    assert.equal(response.status, 200, await response.text());
  };
  await select(hosted, local);
  return () => select(local, hosted);
}

test('diagnostics.memory.get returns the fixture snapshot with zero approvals and preview state unchanged', { timeout: 90_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for the memory fixture');
  let hostedResult;
  let hostedCatalog;
  let samplerReads = 0;
  const providerAdapters = { ...providerTurnAdapters, anthropic: (input, opts) =>
    providerTurnAdapters.anthropic(input, { ...opts, dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async ({ url, init }) => {
        assert.equal(new URL(url).origin, 'https://api.anthropic.com');
        const body = JSON.parse(init.body);
        hostedCatalog ??= body.tools.map(entry => entry.name);
        const result = body.messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
          .find(item => item.type === 'tool_result' && item.tool_use_id === 'fixture_memory');
        if (result) hostedResult = result;
        return frames([
          { type: 'message_start', message: { id: 'fixture-hosted-memory', usage: { input_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: result
            ? { type: 'text', text: '' } : { type: 'tool_use', id: 'fixture_memory', name: META_TOOLS.executeReadonly, input: {} } },
          { type: 'content_block_delta', index: 0, delta: result
            ? { type: 'text_delta', text: 'Complete.' } : { type: 'input_json_delta', partial_json: JSON.stringify({ toolId, input: {} }) } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: result ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 1 } },
          { type: 'message_stop' },
        ]);
      },
    }) };
  const fixture = await actionFixture(t, { ...options, shellOptions: { providerAdapters,
    readMemorySnapshot: async () => { samplerReads++; return snapshot; },
  } });
  const { id } = await fixture.call('apps.create', { name: 'Memory read preview fixture', platform: 'react' });
  await fixture.call('workspace.offline_todo', { id });
  const viewId = randomUUID();
  const session = new AbortController();
  const lease = await fetch(fixture.url + '/api/preview/changes?' + new URLSearchParams({ app: id, view: viewId }),
    { headers: { ...fixture.sessionHeaders(), origin: fixture.url }, signal: session.signal });
  t.after(() => session.abort());
  assert.equal(lease.status, 200);
  const { artifact, leaseVersion } = await fixture.call('workspace.preview', { id, viewId });
  assert.ok(artifact?.revision, 'The preview fixture has a real built revision');
  await fixture.call('workspace.preview_shown', { id, viewId, leaseVersion, visible: true });
  const status = { toolId: 'workspace.preview_status', input: {}, read: true };
  const read = { toolId, input: {}, read: true };
  const local = await fixture.turn([status, read, status], id, { message: 'Read desktop memory without changing my preview.' });
  const before = toolOutput(local.results[0], status.toolId);
  assert.equal(before.shownRevision, artifact.revision);
  assert.deepEqual(toolOutput(local.results[1], toolId), snapshot, 'Local CLI did not return the injected snapshot');
  assert.deepEqual(toolOutput(local.results[2], status.toolId), before);
  assert.equal(local.approvals, 0);
  assert.equal(samplerReads, 1);

  const restoreLocal = await selectHosted(fixture);
  const reply = await fixture.request('agent.reply', { id, prompt: 'Read desktop memory, without changing this preview.',
    windowId: randomUUID(), windowEvents: true }, 'text/event-stream', AbortSignal.timeout(25_000));
  assert.equal(reply.status, 200);
  const sse = await reply.text();
  assert.match(sse, /^event: end$/m, sse);
  assert.deepEqual(hostedCatalog?.sort(), Object.values(META_TOOLS).sort());
  assert.doesNotMatch(sse, /"type":"confirmation"|"kind":"approval(?:_request)?"/);
  assert.ok(hostedResult && !hostedResult.is_error, JSON.stringify(hostedResult));
  const content = typeof hostedResult.content === 'string' ? hostedResult.content : hostedResult.content[0].text;
  assert.deepEqual(JSON.parse(content), snapshot, 'Hosted chat did not return the same injected snapshot');
  assert.equal(samplerReads, 2);
  await restoreLocal();
  const after = await fixture.turn([status], id);
  assert.deepEqual(toolOutput(after.results[0], status.toolId), before);
  session.abort();
});

test("browser-only boot doesn't list the tool", { timeout: 45_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for the browser shell fixture');
  const fixture = await actionFixture(t, options);
  const page = await fixture.page('/apps');
  await page.getByRole('link', { name: 'Apps', exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => typeof window.jenziMemory), 'undefined');
  assert.equal(await chip(page).count(), 0, 'No memory chip without a desktop sampler');
  const steps = ['apps.list', toolId].map(query => ({ toolId: 'search_tools', input: { query } }));
  const { results } = await fixture.turn(steps, undefined, { message: 'Which tools does the browser shell offer?' });
  const hits = results.map(result => {
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content.find(block => block.type === 'text').text);
  });
  assert.ok(hits[0].some(hit => hit.id === 'apps.list'), 'The fixture must inspect a live catalog');
  assert.ok(!hits[1].some(hit => hit.id === toolId), 'Browser-only boot offered the desktop memory tool');
});

const require = createRequire(import.meta.url);
const uiTimeout = { timeout: 8_000 };
const controls = page => page.getByRole('group', { name: 'App controls' });
const chip = page => controls(page).getByRole('button', { name: /^Memory (in use:|unavailable)/ });
const settings = page => controls(page).getByRole('button', { name: 'Settings', exact: true });
const dialog = page => page.getByRole('dialog', { name: 'Memory', exact: true });
const sharedTitle = 'Shared preview fixture';
const phoneTitle = 'Phone preview fixture';

async function installMemoryMetro(workspace) {
  // Install nothing. A local fixture CLI acts as Metro's HTTP child. The real phone runner
  // stages and spawns it, verifies readiness, and owns its listener and teardown.
  const sdk = join(workspace, 'expo', 'sdk-' + expoDependencies.expo);
  await fakeExpoInstall(sdk, { cli: `
    const { createServer } = require('node:http');
    const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
    // The phone runner fetches each OS's Expo Go manifest and the bundle it names before it sends the QR.
    createServer((req, res) => res.end(req.url === '/' && req.headers['expo-platform']
      ? JSON.stringify({ launchAsset: { url: 'http://127.0.0.1:' + port + '/index.bundle?platform=' + req.headers['expo-platform'] + '&dev=true' } })
      : 'packager-status:running')).listen(port, '127.0.0.1', () => console.log('Waiting on http'));
  ` });
}

test('a signed-in browser shows desktop memory and can stop only the owned phone preview', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  let shared, fx;
  let reads = 0;
  // Mirror the desktop sampler using the live shell's process ownership. No
  // injected preload, IPC, arbitrary process ID or mocked Stop handler.
  fx = await actionFixture(t, { ...options, previewListeners: true, shellOptions: {
    async readMemorySnapshot() {
      const metro = fx.memoryPreviews().owned.map(({ appId, pid }) => ({
        ...snapshot.groups[0], appId, canStop: true, processes: [{ ...snapshot.groups[0].processes[0], role: 'metro', pid }],
      }));
      return { ...snapshot, sampleId: ++reads, sampledAt: Date.now(), sharedPreviewIds: [shared],
        groups: [...snapshot.groups, ...metro] };
    },
  } });
  shared = (await fx.call('apps.create', { name: sharedTitle, platform: 'react' })).id;
  const { id } = await fx.call('apps.create', { name: phoneTitle, platform: 'expo', phoneStarter: true });
  await installMemoryMetro(fx.profile);
  const page = await browserTab(fx, '/workspace?app=' + id + '&tab=preview');
  assert.equal(await page.evaluate(() => typeof window.jenziMemory), 'undefined');
  const qr = await readQr(page, 20_000);
  const status = 'http://127.0.0.1:' + qr.port + '/status';
  assert.equal((await fetch(status)).status, 200);
  assert.deepEqual(fx.memoryPreviews().owned.map(item => item.appId), [id]);
  const modal = await openMemory(page);
  const row = title => modal.getByRole('row').filter({ hasText: title });
  await row(sharedTitle).waitFor(uiTimeout);
  await row(phoneTitle).waitFor(uiTimeout);
  assert.equal(await row(sharedTitle).getByRole('button', { name: 'Stop' }).count(), 0);
  assert.equal(await modal.getByRole('button', { name: 'Stop', exact: true }).count(), 1);
  await row(phoneTitle).getByRole('button', { name: 'Stop', exact: true }).click(uiTimeout);
  await row(phoneTitle).waitFor({ state: 'detached', ...uiTimeout });
  assert.ok(reads > 1);
  assert.deepEqual(fx.memoryPreviews().owned, []);
  await assert.rejects(fetch(status));
  assert.ok(await row(sharedTitle).isVisible());
});

// Reuse the run-3 snapshot, but derive groups from the real desktop preview owners.
// Substitute only the sampler binding. The owner preload, IPC, and stop lifecycle stay real.
async function memoryDesktop(t, { mode = 'approximate', previews = false } = {}) {
  const port = Number(process.env.JENZI_PORT);
  const cdpPort = Number(process.env.JENZI_E2E_CDP_PORT);
  assert.ok(scratchRoot && port && cdpPort, 'Set isolated scratch and explicit shell/CDP ports');
  const url = 'http://127.0.0.1:' + port;
  const scratch = await mkdtemp(join(scratchRoot, 'memory-electron-'));
  const workspace = join(scratch, 'workspace');
  let child, browser, exited;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      if (child?.exitCode === null && !child.signalCode) {
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(5_000, undefined, { ref: false })]);
        if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await exited; }
      }
      await unseal(scratch);
      await rm(scratch, { recursive: true, force: true });
    }
  });
  if (previews) await installMemoryMetro(workspace);
  const bootstrap = join(scratch, 'desktop-fixture.mjs');
  const sampler = new URL('../composition/desktop/memory-sampler.ts', import.meta.url).href;
  const desktop = new URL('../desktop.mjs', import.meta.url).href;
  await writeFile(bootstrap, `
    import { registerHooks } from 'node:module';
    registerHooks({ load(url, context, next) {
      if (url !== ${JSON.stringify(sampler)}) return next(url, context);
      return { format: 'module', shortCircuit: true, source: ${JSON.stringify(`
        const base = ${JSON.stringify(snapshot)};
        const mode = ${JSON.stringify(mode)};
        export function bindDesktopMemory(previews) {
          return async () => {
            const { sharedAppIds, owned } = previews();
            const metro = owned.map(({ appId, pid }) => ({ ...base.groups[0], appId, canStop: true,
              memoryBytes: 200_000_000, cpuWarning: true, cpuPercent: 94,
              processes: [{ ...base.groups[0].processes[0], pid, role: 'metro', memoryBytes: 200_000_000, cpuPercent: 94 }] }));
            const memoryBytes = mode === 'unavailable' ? null : 700_000_000;
            const appBytes = memoryBytes === null ? null : memoryBytes - 200_000_000 * metro.length;
            const memoryMetric = mode === 'exact' ? 'physical-footprint' : 'rss';
            return { ...base, approximate: mode === 'approximate', status: memoryBytes === null ? 'unavailable' : 'available',
              total: { ...base.total, memoryBytes, memoryMetric }, sharedPreviewIds: sharedAppIds,
              groups: [{ ...base.groups[0], memoryBytes: appBytes, memoryMetric, processes: memoryBytes === null ? [] :
                [{ ...base.groups[0].processes[0], memoryBytes: appBytes, memoryMetric }] }, ...metro] };
          };
        }
      `)} };
    } });
    const { startDesktop } = await import(${JSON.stringify(desktop)});
    void startDesktop().catch(error => { console.error(error); process.exit(1); });
  `);
  const sandbox = await sandboxShell(scratch);
  try {
    child = spawn(require('electron'), [bootstrap, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], {
      env: { ...process.env, JENZI_CDP_PORT: String(cdpPort), JENZI_SHELL_DATA_DIR: workspace,
        JENZI_ELECTRON_PROFILE: join(scratch, 'profile') }, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } finally { sandbox.restore(); }
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  exited = new Promise(resolve => child.once('exit', resolve));
  for (let i = 0; i < 100 && !output.includes('Jenzi desktop is running at') && child.exitCode === null; i++) await sleep(200);
  assert.match(output, /Jenzi desktop is running at/, output);
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort, { timeout: 10_000 });
  // Jenzi can print that it is running before the window commits its first load; until then its URL is empty.
  const owner = () => browser.contexts()[0].pages().find(page => page.url().startsWith(url));
  for (let i = 0; i < 100 && !owner(); i++) await sleep(100);
  const page = owner();
  assert.ok(page, 'The isolated owner window did not open');
  page.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await page.setViewportSize({ width: 1440, height: 900 });
  await settings(page).waitFor(uiTimeout);
  assert.equal(await page.evaluate(async () => (await window.jenziMemory.getSnapshot()).sampleId), snapshot.sampleId);

  const call = (tool, input) => pageTool(page, tool, input);
  if (!previews) return { page };

  const { id: shared } = await call('apps.create', { name: sharedTitle, platform: 'react' });
  await call('workspace.offline_todo', { id: shared });
  const { id: phone } = await call('apps.create', { name: phoneTitle, platform: 'expo' });
  const { revision } = await call('workspace.read_source', { id: phone });
  await call('workspace.write_files', { id: phone, revision, files: {
    'mobile/src/App.tsx': 'export default function App() { return null; }',
    'core/hooks.ts': 'export const useModel = () => null;',
  } });
  // Reload so the window lists both apps, and before the lease: leaving the page would end it.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await settings(page).waitFor(uiTimeout);
  const viewId = randomUUID();
  const lease = await page.evaluateHandle(async query => {
    const response = await fetch('/api/preview/changes?' + query);
    if (!response.ok) throw new Error(await response.text());
    return response.body.getReader();
  }, String(new URLSearchParams({ app: shared, view: viewId })));
  const leaseDone = lease.evaluate(async reader => {
    while (!(await reader.read()).done) { /* keep the lease open */ }
    return 'disconnected';
  }).catch(() => 'disconnected');
  const { artifact, leaseVersion } = await call('workspace.preview', { id: shared, viewId });
  assert.ok(artifact?.revision, 'The shared fixture built a real preview');
  await call('workspace.preview_shown', { id: shared, viewId, leaseVersion, visible: true });
  const stream = await page.evaluateHandle(async id => {
    const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'workspace.phone_preview', input: { id } }) });
    if (!response.ok) throw new Error(await response.text());
    return response.body.getReader();
  }, phone);
  const reader = { read: () => stream.evaluate(reader => reader.read()) };
  const { url: qr } = await stream.evaluate(async reader => JSON.parse(new TextDecoder().decode((await reader.read()).value)));
  // The QR is Expo's plain exp://<lan-ip>:<port>. The stand-in Metro listens on loopback only, at that port.
  const gateway = 'http://127.0.0.1:' + new URL(qr).port + '/status';
  assert.equal((await fetch(gateway)).status, 200);
  const reading = await page.evaluate(() => window.jenziMemory.getSnapshot());
  assert.deepEqual(reading.sharedPreviewIds, [shared]);
  assert.equal(reading.groups[1].appId, phone);
  assert.equal(reading.groups[1].canStop, true);
  return { page, reader, gateway, leaseDone, metroPid: reading.groups[1].processes[0].pid };
}

async function openMemory(page) {
  await chip(page).waitFor(uiTimeout);
  await chip(page).click(uiTimeout);
  await dialog(page).waitFor(uiTimeout);
  return dialog(page);
}

async function memoryStopFailure(t) {
  const fixture = await actionFixture(t, options);
  const { id } = await fixture.call('apps.create', { name: phoneTitle, platform: 'react' });
  const page = await browserTab(fixture, '/workspace?app=' + id);
  const preview = { ...snapshot.groups[0], appId: id, canStop: true };
  await page.context().addInitScript(reading => {
    window.jenziMemory = {
      async getSnapshot() { return reading; },
      stopPhonePreview() {
        return new Promise((_, reject) => {
          window.finishMemoryStop = code => reject(Object.assign(new Error('Fixture stop failed.'), { code }));
        });
      },
    };
  }, { ...snapshot, groups: [...snapshot.groups, preview] });
  await page.reload();
  const modal = await openMemory(page);
  const stop = modal.getByRole('row').filter({ hasText: phoneTitle }).getByRole('button', { name: 'Stop', exact: true });
  await stop.click(uiTimeout);
  await page.waitForFunction(() => typeof window.finishMemoryStop === 'function', null, uiTimeout);
  return { page, modal, stop,
    close: () => modal.getByRole('button', { name: 'Close', exact: true }).click(uiTimeout),
    fail: code => page.evaluate(code => window.finishMemoryStop(code), code) };
}

test('Memory shows a targeted stop error only until dismissal', { timeout: 45_000 }, async t => {
  const { page, modal, close, fail } = await memoryStopFailure(t);
  const alert = modal.getByRole('alert');
  await fail('PREVIEW_STOP_FAILED');
  await alert.waitFor(uiTimeout);
  const message = await alert.innerText();
  await close();
  await openMemory(page);
  assert.deepEqual({ message, reopenedAlerts: await alert.count() }, {
    message: 'Jenzi could not stop Phone preview fixture. Try again. (PREVIEW_STOP_FAILED)',
    reopenedAlerts: 0,
  });
});

test('Memory ignores stop errors from an earlier dialog', { timeout: 45_000 }, async t => {
  const { page, modal, close, stop, fail } = await memoryStopFailure(t);
  await close();
  await openMemory(page);
  await fail();
  await stop.waitFor(uiTimeout);
  assert.equal(await modal.getByRole('alert').count(), 0);
});

test('desktop renders Memory by Settings', { timeout: 75_000 }, async t => {
  const { page } = await memoryDesktop(t);
  await chip(page).filter({ hasText: '~0.7 GB' }).waitFor(uiTimeout);
  const labels = await settings(page).evaluate(gear => ({ previous: gear.previousElementSibling?.textContent,
    gearHeight: gear.offsetHeight, previousHeight: gear.previousElementSibling?.offsetHeight }));
  assert.equal(labels.previous, '~0.7 GB', 'The fixture total must be directly before Settings');
  assert.equal(labels.previousHeight, labels.gearHeight);
  assert.match(await chip(page).getAttribute('aria-label'), /about 0\.7 GB.*Open details/i);
});

test('modal groups App and running previews', { timeout: 90_000 }, async t => {
  const { page } = await memoryDesktop(t, { previews: true });
  const modal = await openMemory(page);
  const groups = modal.locator('th[scope="rowgroup"]');
  try { await groups.filter({ hasText: sharedTitle }).waitFor(uiTimeout); }
  catch (error) {
    t.diagnostic(JSON.stringify(await page.evaluate(() => ({ visibility: document.visibilityState,
      headings: [...document.querySelectorAll('th[scope="rowgroup"]')].map(node => node.textContent),
      chip: document.querySelector('.jenzi-memory-chip')?.textContent }))));
    throw error;
  }
  assert.match(await groups.first().innerText(), /^App$/);
  const shared = modal.getByRole('row').filter({ hasText: sharedTitle });
  assert.match(await shared.innerText(), /Shared with Jenzi/);
  assert.equal(await shared.getByRole('button', { name: 'Stop' }).count(), 0);
  assert.equal(await modal.getByRole('row').filter({ hasText: phoneTitle }).getByRole('button', { name: 'Stop' }).count(), 1);
  assert.match(await chip(page).getAttribute('aria-label'), /CPU use has stayed high/i);
  assert.equal(await chip(page).locator('.jenzi-memory-warning-dot').count(), 1);
  assert.equal(await modal.getByText('Total memory: ~0.7 GB', { exact: true }).count(), 1);

  const shots = process.env.JENZI_MEMORY_SHOTS;
  if (shots) {
    await mkdir(shots, { recursive: true });
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    for (const mode of ['light', 'dark']) {
      if (await page.locator('html').getAttribute('data-color-scheme') !== mode) {
        await controls(page).getByRole('button', { name: `Switch to ${mode} mode`, exact: true }).click();
      }
      await page.locator(`html[data-color-scheme="${mode}"]`).waitFor({ state: 'attached', ...uiTimeout });
      await page.mouse.move(0, 0);
      await controls(page).screenshot({ path: join(shots, `chip-${mode}.png`), animations: 'disabled' });
      await openMemory(page);
      await groups.filter({ hasText: sharedTitle }).waitFor(uiTimeout);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: join(shots, `modal-${mode}.png`), animations: 'disabled' });
      await modal.getByRole('button', { name: 'Close', exact: true }).click();
    }
  }
});

test('Stop tears down only the chosen preview', { timeout: 90_000 }, async t => {
  const { page, reader, gateway, leaseDone, metroPid } = await memoryDesktop(t, { previews: true });
  const modal = await openMemory(page);
  const phone = modal.getByRole('row').filter({ hasText: phoneTitle });
  await phone.getByRole('button', { name: 'Stop' }).click(uiTimeout);
  await phone.waitFor({ state: 'detached', ...uiTimeout });
  assert.equal((await reader.read()).done, true, 'Stop closed the phone stream');
  assert.throws(() => process.kill(metroPid, 0), { code: 'ESRCH' });
  await assert.rejects(fetch(gateway, { signal: AbortSignal.timeout(2_000) }), /fetch failed/);
  assert.match(await modal.getByRole('row').filter({ hasText: sharedTitle }).innerText(), /Shared with Jenzi/);
  const reading = await page.evaluate(() => window.jenziMemory.getSnapshot());
  assert.equal(reading.sharedPreviewIds.length, 1, 'The other preview still holds its live lease');
  assert.equal(await Promise.race([leaseDone, Promise.resolve('active')]), 'active');
});

test('Memory opens by keyboard, restores focus and shows unavailable as a dash', { timeout: 75_000 }, async t => {
  const { page } = await memoryDesktop(t, { mode: 'unavailable' });
  const button = chip(page);
  await button.waitFor(uiTimeout);
  assert.equal(await button.innerText(), 'Memory —');
  await button.focus();
  await page.keyboard.press('Enter');
  const modal = dialog(page);
  const close = modal.getByRole('button', { name: 'Close', exact: true });
  await modal.waitFor(uiTimeout);
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close', null, uiTimeout);
  await page.keyboard.press('Tab');
  assert.ok(await close.evaluate(node => node === document.activeElement), 'Tab stays inside the single-action dialog');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached', ...uiTimeout });
  assert.ok(await button.evaluate(node => node === document.activeElement), 'Escape restores focus to Memory');
  await page.keyboard.press('Space');
  await modal.waitFor(uiTimeout);
  await close.click();
  await modal.waitFor({ state: 'detached', ...uiTimeout });
  assert.ok(await button.evaluate(node => node === document.activeElement), 'Close restores focus to Memory');
});

test('desktop Memory omits the approximation mark for an exact source', { timeout: 75_000 }, async t => {
  const { page } = await memoryDesktop(t, { mode: 'exact' });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent === '0.7 GB'), null, uiTimeout);
  assert.match(await chip(page).getAttribute('aria-label'), /^Memory in use: 0\.7 GB/);
});

test('browser shell hides desktop Memory', { timeout: 45_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for the browser shell fixture');
  const fixture = await actionFixture(t, options);
  const page = await fixture.page('/apps');
  await settings(page).waitFor(uiTimeout);
  assert.equal(await page.evaluate(() => typeof window.jenziMemory), 'undefined');
  assert.equal(await controls(page).getByRole('button', { name: /memory/i }).count(), 0);
  // The existing Observability page must also load without importing Electron into the browser.
  await page.getByRole('link', { name: 'Observability', exact: true }).click(uiTimeout);
  await page.getByRole('heading', { name: 'Observability', exact: true }).waitFor(uiTimeout);
  assert.equal(await controls(page).getByRole('button', { name: /memory/i }).count(), 0);
});
