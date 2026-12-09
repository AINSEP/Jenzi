import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { startShell } from '../server/start.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

export async function unseal(path) {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await unseal(join(path, entry.name));
  }
}

export async function actionFixture(t, { scratchRoot = tmpdir(), probeCodex = false, sandbox = false, shellOptions, outsideRepoAgent = false, outsideRepoWorkspace = false, selectFixtureModel = false, executionReadyTimeoutMs = 25_000, previewListeners = false } = {}) {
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
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await shell?.close(); } finally {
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
        } finally { isolated?.restore(); }
      }
    }
  });
  await mkdir(bin);
  const fixture = await readFile(new URL('./fixtures/claude.mjs', import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  for (const name of ['mcp-tool-roster.mjs', ...(probeCodex ? ['codex'] : [])]) {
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
    const headers = { origin: shell.url, 'content-type': 'application/json' };
    const response = await fetch(settingsUrl, { headers });
    assert.equal(response.status, 200, 'Read the fixture execution selection');
    const previous = await response.json();
    const next = { ...previous, localCli: { ...previous.localCli, modelByAgentId: { claude: fixtureModel } } };
    const save = await fetch(settingsUrl, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
    assert.equal(save.status, 200, 'Select the fixture model instead of probing a native default');
    await save.json();
  }
  async function request(tool, input, accept = 'application/json', signal) {
    return fetch(shell.url + '/api/tools/call', { method: 'POST',
      headers: { origin: shell.url, 'content-type': 'application/json', accept, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ tool, input }), signal });
  }
  async function call(tool, input) {
    const response = await request(tool, input);
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 500));
    return body;
  }
  async function page(route = '/agent-chat', navigationOptions) {
    browser ??= await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    if (repoLocal) await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === shell.url) return route.fallback();
      // The real linked web export and Board API have dedicated loopback listeners.
      if (previewRange && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
        Number(url.port) >= Number(previewRange[1]) && Number(url.port) <= Number(previewRange[2])) return route.fallback();
      // Resolve the shell's optional stylesheet locally. No font downloads or
      // console errors from the intentional offline fallback.
      if (request.resourceType() === 'stylesheet' && url.href ===
        'https://fonts.googleapis.com/css2?family=Inter+Tight:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap') {
        return route.fulfill({ contentType: 'text/css', body: '' });
      }
      return route.abort();
    });
    const tab = await context.newPage();
    if (selectFixtureModel) {
      // Same deterministic inventory as the AI Providers browser fixture. Agent replies
      // still go through the real shell, native launcher and run-scoped MCP bridge.
      await tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
        ? route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok',
          models: [{ id: fixtureModel, label: 'Fixture Sonnet' }] }] })
        : route.fallback());
    }
    const executionReady = selectFixtureModel && tab.waitForResponse(response => response.ok()
      && response.request().method() === 'GET' && response.url().endsWith('/api/ai-providers/settings'), { timeout: executionReadyTimeoutMs });
    if (executionReady) void executionReady.catch(() => {});
    tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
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
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    // The top bar's toggle is on every page.
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await dock.getByPlaceholder('Message Jenzi…').fill(prompt(steps, target, message));
    // Observe the terminal frame before Jini handles it and cancels the upstream fetch.
    await tab.evaluate(() => {
      const original = window.fetch;
      window.__fixtureReply = new Promise((resolve, reject) => {
        window.fetch = async (...args) => {
          const response = await original(...args);
          if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')
              || typeof args[1]?.body !== 'string' || JSON.parse(args[1].body).tool !== 'agent.reply.follow') return response;
          window.fetch = original;
          const signal = args[1]?.signal;
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          const decoder = new TextDecoder();
          let text = '';
          const body = response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
              text += decoder.decode(chunk, { stream: true });
              if (/(?:^|\n\n)event: end\n[^\n]*\n\n/.test(text)) resolve(text);
              controller.enqueue(chunk);
            },
            flush() { resolve(text + decoder.decode()); },
          }));
          return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
        };
      });
    });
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
    const events = parseEvents(await tab.evaluate(() => window.__fixtureReply));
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
  return { url: shell.url, profile, scratch, isolated, call, request, page, turn, send, probe, restartShell, log };
}

function parseEvents(text) {
  return text.split('\n\n').flatMap(block => {
    const kind = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    return data ? [{ kind, data: JSON.parse(data) }] : [];
  });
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
