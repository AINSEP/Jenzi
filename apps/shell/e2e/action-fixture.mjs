import { bindShellSession } from '../server/browser-session.mjs';
import { watchBoundaryErrors } from './fixtures/boundary-errors.mjs';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newCase } from './browser.mjs';
import { observeReply, parseEvents, shellTools } from './shell-tools.mjs';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { startShell } from '../server/start.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { unsealDirs } from './sealed-guidance.mjs';

/** Makes a test's own scratch tree deletable again: the one shared unseal step (sealed-guidance.mjs). */
export const unseal = path => unsealDirs({ root: path });

/** A close that hangs is killed by the suite's own time limit with nothing in the log, so say which one it was. */
async function namedIfStuck(what, closing) {
  const timer = setTimeout(() => console.error(`[fixture] Still closing ${what} after 60 s. Open handles: ${process.getActiveResourcesInfo().join(', ')}`), 60_000);
  try { await closing; } finally { clearTimeout(timer); }
}

// Capture V8 ranges for the shell's own Vite modules. Omit script bodies and runtime URLs.
function rendererCoverage(directory) {
  const tabs = new Map();
  const features = '/@fs' + new URL('../../../features/', import.meta.url).pathname;
  function pathFor(url, origin) {
    const entry = URL.parse(url);
    if (entry?.origin !== origin) return;
    if (entry.pathname.startsWith('/src/')) return 'apps/shell' + entry.pathname;
    if (entry.pathname.startsWith(features)) return 'features/' + entry.pathname.slice(features.length);
  }
  return {
    async start(tab, origin) {
      if (!directory) return;
      await tab.coverage.startJSCoverage({ resetOnNavigation: false });
      tabs.set(tab, origin);
    },
    async finish() {
      if (!tabs.size) return;
      await mkdir(directory, { recursive: true });
      for (const [tab, origin] of tabs) {
        if (tab.isClosed()) continue;
        const coverage = await tab.coverage.stopJSCoverage();
        const scripts = coverage.flatMap(({ url, functions }) => {
          const path = pathFor(url, origin);
          return path ? [{ path, functions }] : [];
        });
        if (scripts.length) await writeFile(join(directory, randomUUID() + '.json'), JSON.stringify(scripts));
      }
    },
  };
}

// Names what keeps a test file alive after its last fixture has closed. It never holds the file open itself.
let idleReport;
function reportIfStillAlive() {
  clearTimeout(idleReport);
  idleReport = setTimeout(() => console.error(`[fixture] Still running 60 s after the last fixture closed. Open handles: ${process.getActiveResourcesInfo().join(', ')}`), 60_000);
  idleReport.unref();
}

export async function actionFixture(t, { scratchRoot = tmpdir(), probeCodex = false, sandbox = false, shellOptions, outsideRepoAgent = false, outsideRepoWorkspace = false, selectFixtureModel = false, executionReadyTimeoutMs = 25_000, previewListeners = false, claudeFixture = 'claude.mjs' } = {}) {
  const repoLocal = process.env.JENZI_E2E_REPO_LOCAL === '1';
  const fixtureModel = typeof selectFixtureModel === 'string' ? selectFixtureModel : 'claude-sonnet-fixture';
  const previewRange = repoLocal && previewListeners ? /^([0-9]+)-([0-9]+)$/.exec(process.env.JENZI_PORT_RANGE ?? '') : null;
  if (repoLocal && previewListeners) assert.ok(previewRange, 'Set an explicit JENZI_PORT_RANGE for the Preview fixtures');
  if (repoLocal && !relative(fileURLToPath(new URL('../../../', import.meta.url)), scratchRoot).startsWith('ADS-memory/.local-artifacts/')) {
    throw new Error('A repo-local scripted engine requires a sandbox and repository scratch root.');
  }
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'jenzi-actions-'));
  // A real Jenzi engine intentionally cannot start with its working directory inside the source tree.
  // The scripted engine can use separate sibling roots within scratch: no native CLI reads repo instructions.
  const fixtureRepo = repoLocal ? join(scratch, 'fixture-repo') : undefined;
  if (fixtureRepo) await mkdir(fixtureRepo);
  const outside = outsideRepoAgent && !repoLocal ? await mkdtemp(join(homedir(), '.jenzi-e2e-isolation-')) : undefined;
  const isolated = sandbox || repoLocal ? await sandboxShell(scratch, { outsideRepoHome: outside && join(outside, 'home') }) : undefined;
  const profile = join(outsideRepoWorkspace && outside ? outside : scratch, 'profile');
  const bin = join(scratch, 'bin');
  const launches = join(scratch, 'launches.jsonl');
  const path = process.env.PATH;
  const previousDataDir = process.env.JENZI_SHELL_DATA_DIR;
  const previousCodexHome = process.env.CODEX_HOME;
  const hash = createHash('sha256').update(profile).digest('hex').slice(0, 24);
  let shell;
  const contexts = [];
  const coverage = rendererCoverage(process.env.E2E_RENDERER_COVERAGE_DIR);
  clearTimeout(idleReport);
  t.after(async () => {
    try {
      try { await coverage.finish(); }
      finally { await namedIfStuck('the browser', Promise.all(contexts.map(context => context.close()))); }
    } finally {
      try { await namedIfStuck('the shell', shell?.close()); } finally {
        process.env.PATH = path;
        if (previousDataDir === undefined) delete process.env.JENZI_SHELL_DATA_DIR;
        else process.env.JENZI_SHELL_DATA_DIR = previousDataDir;
        if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
        else process.env.CODEX_HOME = previousCodexHome;
        try {
          await rm(join(homedir(), '.jenzi-agent-' + hash), { recursive: true, force: true });
          if (outside) {
            await unseal(outside);
            await rm(outside, { recursive: true, force: true });
          }
          await unseal(scratch);
          await rm(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
        } finally {
          isolated?.restore();
          reportIfStillAlive();
        }
      }
    }
  });
  await mkdir(bin);
  const fixture = await readFile(new URL('./fixtures/' + claudeFixture, import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  for (const name of ['claude-live.mjs', 'mcp-tool-roster.mjs', ...(probeCodex ? ['codex-live.mjs', 'codex'] : [])]) {
    const source = await readFile(new URL('./fixtures/' + name.replace(/^codex$/, 'codex.mjs'), import.meta.url), 'utf8');
    await writeFile(join(bin, name), source.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  }
  if (probeCodex) {
    process.env.CODEX_HOME = join(scratch, 'codex-home');
    await mkdir(process.env.CODEX_HOME);
  }
  process.env.PATH = bin + ':' + path;
  process.env.JENZI_SHELL_DATA_DIR = profile;
  shell = await startShell({ ...shellOptions, ...(fixtureRepo && { repoRoot: fixtureRepo }) });
  if (selectFixtureModel) {
    const settingsUrl = shell.url + '/api/ai-providers/settings';
    const headers = { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' };
    const response = await fetch(settingsUrl, { headers });
    assert.equal(response.status, 200, 'Read the fixture execution selection');
    const previous = await response.json();
    const next = { ...previous, localCli: { ...previous.localCli, agentId: 'claude', modelByAgentId: { claude: fixtureModel } } };
    const save = await fetch(settingsUrl, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
    assert.equal(save.status, 200, 'Select the fixture model instead of probing a native default');
    await save.json();
    const saved = await fetch(settingsUrl, { headers });
    assert.equal(saved.status, 200);
    const { localCli } = await saved.json();
    assert.equal(localCli.agentId, 'claude');
    assert.equal(localCli.modelByAgentId?.claude, fixtureModel);
  }
  const session = { url: shell.url, sessionHeaders: () => shell.sessionHeaders() };
  const { request, call } = shellTools(session);
  async function page(route = '/agent-chat', navigationOptions, prepareContext) {
    const context = await newCase({ viewport: { width: 1440, height: 950 } });
    contexts.push(context);
    if (repoLocal) await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === shell.url) return route.fallback();
      // The real linked web export and Board API have dedicated loopback listeners.
      if (previewRange && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
        Number(url.port) >= Number(previewRange[1]) && Number(url.port) <= Number(previewRange[2])) return route.fallback();
      return route.abort();
    });
    if (prepareContext) await prepareContext(context);
    else await bindShellSession(context, session);
    return contextPage(context, route, navigationOptions);
  }
  // Additional tabs share the browser connection pool, cookies and origin storage.
  async function contextPage(context, route, navigationOptions) {
    const tab = await context.newPage();
    await coverage.start(tab, shell.url);
    // Main frame only: an init script also targets sandboxed screen frames, and Chrome logs each refusal as an error.
    tab.on('domcontentloaded', () => void tab.evaluate(watchBoundaryErrors).catch(() => {}));
    if (selectFixtureModel) {
      // Same deterministic inventory as the AI Providers browser fixture. Agent replies
      // still go through the real shell, native launcher and run-scoped MCP bridge.
      await tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
        ? route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok',
          supportsNativeToolAccess: true, supportsSubagents: true, models: [{ id: fixtureModel, label: 'Fixture Sonnet' }] }] })
        : route.fallback());
    }
    const executionReady = selectFixtureModel && tab.waitForResponse(response => response.ok()
      && response.request().method() === 'GET' && response.url().endsWith('/api/ai-providers/settings'), { timeout: executionReadyTimeoutMs });
    if (executionReady) void executionReady.catch(() => {});
    tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
    // An error boundary catches a render crash, so it reaches only the console.
    tab.on('console', message => { if (message.type() === 'error') t.diagnostic(message.text().slice(0, 1500)); });
    await tab.goto(shell.url + route, navigationOptions);
    if (executionReady) await executionReady;
    return tab;
  }
  const prompt = (steps, target, message = '') => (message && message + '\n\n') + 'Fixture tool calls ' + Buffer.from(JSON.stringify(steps.map(step => ({ ...step, target })))).toString('base64url');
  const log = async () => (await readFile(launches, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  })).trim().split('\n').filter(Boolean).map(JSON.parse);
  async function records(steps, target) {
    const lines = await log();
    const rows = lines.filter(row => row.target === target);
    assert.deepEqual(rows.map(({ toolId, input }) => ({ toolId, input })), steps.map(({ toolId, input }) => ({ toolId, input })),
      'The fixture did not reach the Jini tool bridge: ' + JSON.stringify(lines.filter(row => row.fixtureError)));
    return rows.map(({ result }) => result);
  }
  async function send(tab, steps, message) {
    const target = randomUUID();
    const fullPage = new URL(tab.url()).pathname === '/chat';
    const dock = fullPage ? tab.getByRole('region', { name: 'Chat', exact: true })
      : tab.getByRole('complementary', { name: 'Assistant' });
    // On /chat the toggle returns to the previous page. Never navigate away before testing the full-page composer.
    if (!fullPage && !await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await dock.locator('textarea.jini-composer-input').fill(prompt(steps, target, message));
    const { reply } = await observeReply(tab, target);
    const turnResponse = tab.waitForResponse(response => {
      const request = response.request();
      return request.method() === 'POST' && response.url().endsWith('/api/tools/call')
        && request.postDataJSON()?.tool === 'agent.reply.start';
    }, { timeout: 20_000 });
    void turnResponse.catch(() => {});
    await dock.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 15_000 });
    const response = await turnResponse.catch(async error => {
      const alerts = await dock.getByRole('alert').allTextContents();
      t.diagnostic((await dock.innerText()).slice(-1500));
      throw new Error('The composer did not start an agent reply. ' + alerts.join(' '), { cause: error });
    });
    if (response.status() !== 202) {
      assert.fail('The composer reply did not receive a run receipt: ' + response.status() + ' ' + (await response.text()).slice(0, 500));
    }
    const events = parseEvents(await reply);
    assert.equal(events.find(({ kind }) => kind === 'end')?.data.status, 'succeeded', JSON.stringify(events.slice(-5)));
    assertTurn(events);
    return { events, results: await records(steps, target) };
  }
  async function turn(steps, id, { message = '', threadId, replyId, previousReplyId, onApproval } = {}) {
    const target = randomUUID();
    const windowId = onApproval ? randomUUID() : undefined;
    const input = prompt(steps, target, message);
    const response = await request('agent.reply', { id, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
      prompt: input, message: threadId ? input : undefined, threadId, replyId, previousReplyId,
      windowId, windowEvents: Boolean(onApproval), preferSubagents: false }, 'text/event-stream',
      onApproval || threadId ? AbortSignal.timeout(45_000) : undefined);
    assert.equal(response.status, 200, 'The local chat turn could not start');
    const events = [];
    let approvals = 0;
    for await (const frame of decodeSseStream({ source: response.body })) {
      const data = JSON.parse(frame.data);
      events.push({ kind: frame.event, data });
      if (frame.event === 'window' && data.type === 'confirmation' && data.html) {
        assert.ok(onApproval, 'Unexpected owner approval card');
        approvals++;
        const decision = await onApproval(data);
        await call('workspace.confirmation_answer', { token: data.token, windowId, decision });
      }
    }
    assertTurn(events);
    return { events, approvals, results: await records(steps, target) };
  }
  async function probe(engine, message, { appId, threadId, replyId, previousReplyId, useConnector = false, openBrowser = false } = {}) {
    const target = randomUUID();
    const prompt = message + '\nFixture tool roster ' + target + (useConnector ? '\nFixture uses connector ' + target : '') +
      (openBrowser ? '\nFixture delegated browser open ' + target : '');
    const response = await request('agent.reply', {
      id: appId, selection: { agentId: engine, model: engine === 'claude' ? 'claude-sonnet-fixture' : 'gpt-6.1-sol' },
      prompt, message: prompt, threadId, replyId, previousReplyId, preferSubagents: false,
    }, 'text/event-stream');
    assert.equal(response.status, 200);
    assertTurn(parseEvents(await response.text()));
    const row = (await log()).find(row => row.rosterTarget === target);
    assert.ok(row, 'No engine MCP roster recorded for ' + engine);
    assert.equal(row.rosterError, undefined, row.rosterError);
    return row.roster;
  }
  async function restartShell(start = () => startShell(shellOptions)) {
    await shell.close();
    shell = await start();
  }
  return { ...session, profile, scratch, isolated, call, request, page, turn, send, probe, restartShell, log,
    sibling: (tab, route, options) => contextPage(tab.context(), route, options),
    memoryPreviews: () => shell.memoryPreviews() };
}

function assertTurn(events) {
  assert.ok(events.some(({ kind }) => kind === 'end'), JSON.stringify(events.filter(({ kind }) => kind === 'error')));
  assert.ok(!events.some(({ data }) => ['approval_request', 'approval'].includes(data?.kind)), 'Unexpected owner approval');
}

export function toolOutput(result, tool) {
  assert.ok(!result?.isError && result?.content, tool + ': ' + JSON.stringify(result));
  const payload = result.structuredContent ?? JSON.parse(result.content.find(block => block.type === 'text').text);
  assert.equal(payload.status, 'completed', tool + ': ' + JSON.stringify(payload));
  return payload.output;
}
