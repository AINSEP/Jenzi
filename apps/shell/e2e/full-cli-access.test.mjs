import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { evalProfilePrefix } from '@jenzi/chat';
import { startShell } from '../server/start.mjs';
import { actionFixture } from './action-fixture.mjs';
import { setPermissions } from './fixtures/agent-permissions.mjs';

async function checkLaunch(fx, profile, appId) {
  const message = 'Inspect the workspace in the ' + profile + ' profile.';
  await fx.probe('claude', message, { appId });
  const claude = (await fx.log()).find(row => row.prompt?.includes(message));
  assert.ok(claude?.args, profile + ' did not launch Claude');

  const entries = (await fx.log()).length;
  await fx.probe('codex', message, { appId });
  const codex = (await fx.log()).slice(entries).find(row => row.launchArgs);
  assert.ok(codex?.launchArgs, profile + ' did not launch Codex');

  const args = claude.args;
  const mode = args[args.indexOf('--permission-mode') + 1];
  assert.ok(args.includes('--disallowedTools') || mode === 'bypassPermissions', 'Claude did not declare an access policy');
  const sandbox = codex.launchArgs.findLast(arg => arg.startsWith('sandbox_mode='));
  assert.ok(['sandbox_mode="danger-full-access"', 'sandbox_mode="read-only"'].includes(sandbox), 'Codex sandbox: ' + sandbox);
  return [mode === 'bypassPermissions', sandbox === 'sandbox_mode="danger-full-access"'];
}

test('Claude and Codex honor full CLI access for new, older, explicitly restricted and eval profiles', { timeout: 120_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, probeCodex: true });
  const app = await fx.call('apps.create', { name: 'Access fixture', platform: 'react' });
  const results = {};
  results.new = await checkLaunch(fx, 'new', app.id);

  // An older ledger can have Chat settings without any saved Agent permissions.
  await fx.call('chat.behavior.set', { key: 'alwaysOn', value: false });
  await fx.restartShell();
  assert.equal((await fx.call('chat.behavior.get', {})).alwaysOn, false);
  results.older = await checkLaunch(fx, 'older', app.id);

  await setPermissions(fx.call, false);
  await fx.restartShell();
  results.restricted = await checkLaunch(fx, 'restricted', app.id);

  const evalRoot = await mkdtemp(join(fx.scratch, evalProfilePrefix));
  await fx.restartShell(() => {
    process.env.JENZI_SHELL_DATA_DIR = join(evalRoot, 'profile');
    return startShell({ scopedWorkspace: true, evalSession: true });
  });
  const evalApp = await fx.call('apps.create', { name: 'Eval fixture', platform: 'react' });
  results.eval = await checkLaunch(fx, 'eval', evalApp.id);

  assert.deepEqual(results, { new: [true, true], older: [true, true], restricted: [false, false], eval: [false, false] });
});

// OpenCode cannot show a card of its own, so Jini loads a delete approval plugin into it. The scripted CLI speaks
// OpenCode's live protocol and loads that plugin as OpenCode does, when its session starts, unless the test has
// written the `skipPlugins` file. No model is behind it.
const scriptedOpenCode = (receipt, skipPlugins) => `#!${process.execPath}
const fs = process.getBuiltinModule('node:fs');
const args = process.argv.slice(2);
const record = row => fs.appendFileSync(${JSON.stringify(receipt)}, JSON.stringify(row) + '\\n');
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');

async function loadPlugins() {
  const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
  const hooks = [];
  for (const url of config.plugin ?? []) hooks.push(await (await import(url)).default({ directory: process.cwd() }));
  for (const hook of hooks) await hook.config?.(config);
  return hooks;
}

async function remove(hooks, file) {
  fs.writeFileSync(file, 'keep until the owner answers');
  let refused = false;
  try {
    for (const hook of hooks) {
      await hook['tool.execute.before']({ tool: 'bash', callID: file, sessionID: 'ses_fixture' }, { args: { command: 'rm ' + file } });
    }
    fs.unlinkSync(file);
  } catch { refused = true; }
  record({ file, refused, exists: fs.existsSync(file) });
}

// A real session offers its models as a config option. Jini refuses an OpenCode run whose selected model is not offered.
const configOptions = [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'anthropic/claude-sonnet-5',
  options: [{ value: 'anthropic/claude-sonnet-5', name: 'Claude Sonnet 5' }] }];

let hooks = [];
async function answer({ id, method }) {
  if (method === 'session/new' && !fs.existsSync(${JSON.stringify(skipPlugins)})) hooks = await loadPlugins();
  if (method !== 'session/prompt') {
    return send({ id, result: method === 'initialize' ? { protocolVersion: 1 } : { sessionId: 'ses_fixture', configOptions } });
  }
  if (hooks.length) {
    await remove(hooks, 'denied.txt');
    await remove(hooks, 'approved.txt');
  }
  send({ method: 'session/update', params: { sessionId: 'ses_fixture',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fixture OpenCode replied.' } } } });
  send({ id, result: { stopReason: 'end_turn' } });
}

record({ args });
if (args.includes('--version')) console.log('1.18.31');
else if (args.includes('--help')) console.log('--format --auto');
else if (args[0] === 'models') console.log('anthropic/claude-sonnet-5');
else if (args[0] === 'acp') {
  process.getBuiltinModule('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line);
    if (message.method && message.id !== undefined) void answer(message);
  });
}
`;

test('an OpenCode chat with full CLI access runs, and its deletes still ask for approval', { timeout: 120_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const receipt = join(fx.scratch, 'opencode.jsonl');
  const skipPlugins = join(fx.scratch, 'opencode-skip-plugins');
  await writeFile(join(fx.scratch, 'bin', 'opencode-cli'), scriptedOpenCode(receipt, skipPlugins), { mode: 0o700 });
  await setPermissions(fx.call, true);
  const { id } = await fx.call('apps.create', { name: 'OpenCode fixture', platform: 'react' });

  async function turn(message, decisions = []) {
    const { id: threadId } = await fx.call('chat.create', { appId: id });
    const windowId = randomUUID();
    const replyId = randomUUID();
    const started = await fx.request('agent.reply.start', { id, threadId, replyId, prompt: message, message,
      selection: { agentId: 'opencode', model: 'anthropic/claude-sonnet-5' }, windowId, windowEvents: true });
    assert.equal(started.status, 202);
    const { runId } = await started.json();
    const response = await fx.request('agent.reply.follow', { id, threadId, replyId, runId, after: 0, live: true, windowId },
      'text/event-stream', AbortSignal.timeout(45_000));
    const events = [];
    const cards = [];
    for await (const frame of decodeSseStream({ source: response.body })) {
      const data = JSON.parse(frame.data);
      events.push({ kind: frame.event, data });
      if (frame.event !== 'window' || data.type !== 'confirmation' || !data.html) continue;
      const decision = decisions[cards.push(data.html) - 1];
      assert.ok(decision, 'Unexpected owner approval card');
      await fx.call('workspace.confirmation_answer', { token: data.token, windowId, decision });
    }
    return { cards, events, end: events.find(({ kind }) => kind === 'end')?.data, seen: JSON.stringify(events) };
  }
  const receipts = async () => (await readFile(receipt, 'utf8')).trim().split('\n').map(JSON.parse);

  const guarded = await turn('Tidy this app.', ['deny', 'approve']);
  assert.equal(guarded.end?.status, 'succeeded', guarded.seen);
  assert.equal(guarded.cards.length, 2, guarded.seen);
  assert.match(guarded.cards[0], /denied\.txt/);
  assert.match(guarded.cards[1], /approved\.txt/);
  assert.match(guarded.seen, /Fixture OpenCode replied\./);
  assert.deepEqual((await receipts()).filter(row => row.file), [
    { file: 'denied.txt', refused: true, exists: true },
    { file: 'approved.txt', refused: false, exists: false },
  ]);

  // A run whose hook never loads fails, and the CLI is never given the prompt.
  await writeFile(skipPlugins, '');
  const unguarded = await turn('Inspect this app again.');
  assert.equal(unguarded.end?.status, 'failed', unguarded.seen);
  assert.match(unguarded.end.error, /could not load its native delete approval hook/);
  assert.doesNotMatch(unguarded.seen, /Fixture OpenCode replied\./);
  assert.equal(unguarded.cards.length, 0);
});
