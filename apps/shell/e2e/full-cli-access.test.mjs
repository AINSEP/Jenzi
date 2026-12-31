import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { evalProfilePrefix } from '@jenzi/chat';
import { startShell } from '../server/start.mjs';
import { actionFixture } from './action-fixture.mjs';
import { setPermissions } from './fixtures/agent-permissions.mjs';
import { parseEvents } from './shell-tools.mjs';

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

// What happens on Jini 0.7.68: OpenCode receives Jenzi's tools through OPENCODE_CONFIG_CONTENT, so its live session
// cannot start, and Jini refuses a turn that could delete without asking. When Jenzi moves to Jini 0.7.69, change this
// test to assert that the turn is accepted and runs with the delete approval card.
test('an OpenCode chat with full CLI access is refused before the CLI starts', { timeout: 120_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const launches = join(fx.scratch, 'opencode.jsonl');
  // Answers Jini's setup probes and records every invocation. No model is behind it.
  await writeFile(join(fx.scratch, 'bin', 'opencode-cli'), `#!${process.execPath}
const args = process.argv.slice(2);
process.getBuiltinModule('node:fs').appendFileSync(${JSON.stringify(launches)}, JSON.stringify(args) + '\\n');
if (args.includes('--version')) console.log('1.18.31');
else if (args.includes('--help')) console.log('--format --auto');
else if (args[0] === 'models') console.log('anthropic/claude-sonnet-5');
`, { mode: 0o700 });
  await setPermissions(fx.call, true);
  const { id } = await fx.call('apps.create', { name: 'OpenCode fixture', platform: 'react' });
  const { id: threadId } = await fx.call('chat.create', { appId: id });
  const replyId = randomUUID();
  const message = 'Inspect this app.';
  const started = await fx.request('agent.reply.start', { id, threadId, replyId, prompt: message, message,
    selection: { agentId: 'opencode', model: 'anthropic/claude-sonnet-5' } });
  assert.equal(started.status, 202);
  const { runId } = await started.json();
  const reply = await fx.request('agent.reply.follow', { id, threadId, replyId, runId }, 'text/event-stream');
  const events = parseEvents(await reply.text());

  const end = events.find(({ kind }) => kind === 'end')?.data;
  assert.equal(end?.status, 'failed', JSON.stringify(events));
  assert.match(end.error, /live session could not start.*\(DELETE_APPROVAL_UNAVAILABLE\)/s);
  const calls = (await readFile(launches, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(calls.some(args => args[0] === 'models'), 'Jenzi did not find the scripted OpenCode');
  assert.deepEqual(calls.filter(args => args[0] === 'acp' || args[0] === 'run' && !args.includes('--help')), [],
    'OpenCode was started');
});
