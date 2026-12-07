import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

async function unseal(path) {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await unseal(join(path, entry.name));
  }
}

export async function actionFixture(t, { scratchRoot = tmpdir(), probeCodex = false, sandbox = false } = {}) {
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'jenzi-actions-'));
  const isolated = sandbox ? await sandboxShell(scratch) : undefined;
  const profile = join(scratch, 'profile');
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
          await unseal(scratch);
          await rm(scratch, { recursive: true, force: true });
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
  shell = await startShell();
  async function request(tool, input, accept = 'application/json') {
    return fetch(shell.url + '/api/tools/call', { method: 'POST',
      headers: { origin: shell.url, 'content-type': 'application/json', accept, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ tool, input }) });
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
    const tab = await context.newPage();
    await tab.goto(shell.url + route, navigationOptions);
    return tab;
  }
  const prompt = (steps, target, message = '') => (message && message + '\n\n') + 'Fixture tool calls ' + Buffer.from(JSON.stringify(steps.map(step => ({ ...step, target })))).toString('base64url');
  const log = async () => (await readFile(launches, 'utf8')).trim().split('\n').map(JSON.parse);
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
    // The top bar's toggle is on every page; the sidebar's Agent chat row is only in the Jenzi tab.
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await dock.getByPlaceholder('Message Jenzi…').fill(prompt(steps, target, message));
    // Clone the stream in the page before Jini cancels its reader at the terminal frame.
    await tab.evaluate(() => {
      const original = window.fetch;
      window.__fixtureReply = new Promise((resolve, reject) => {
        window.fetch = async (...args) => {
          const response = await original(...args);
          if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
            window.fetch = original;
            response.clone().text().then(resolve, reject);
          }
          return response;
        };
      });
    });
    await dock.getByRole('button', { name: 'Send', exact: true }).click();
    const events = parseEvents(await tab.evaluate(() => window.__fixtureReply));
    assertTurn(events);
    return { events, results: await records(steps, target) };
  }
  async function turn(steps, id) {
    const target = randomUUID();
    const response = await request('agent.reply', { id, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
      prompt: prompt(steps, target), preferSubagents: false }, 'text/event-stream');
    assert.equal(response.status, 200);
    const events = parseEvents(await response.text());
    assertTurn(events);
    return { events, results: await records(steps, target) };
  }
  async function probe(engine, message, { threadId, replyId, previousReplyId, useConnector = false, openBrowser = false } = {}) {
    const target = randomUUID();
    const prompt = message + '\nFixture tool roster ' + target + (useConnector ? '\nFixture uses connector ' + target : '') +
      (openBrowser ? '\nFixture delegated browser open ' + target : '');
    const response = await request('agent.reply', {
      selection: { agentId: engine, model: engine === 'claude' ? 'claude-sonnet-fixture' : 'gpt-6.1-sol' },
      prompt, message: prompt, threadId, replyId, previousReplyId, preferSubagents: false,
    }, 'text/event-stream');
    assert.equal(response.status, 200);
    assertTurn(parseEvents(await response.text()));
    const row = (await log()).find(row => row.rosterTarget === target);
    assert.ok(row, 'No engine MCP roster recorded for ' + engine);
    assert.equal(row.rosterError, undefined, row.rosterError);
    return row.roster;
  }
  async function restartShell() {
    await shell.close();
    shell = await startShell();
  }
  return { url: shell.url, profile, isolated, call, page, turn, send, probe, restartShell };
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
