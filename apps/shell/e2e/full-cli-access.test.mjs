import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { evalProfilePrefix } from '../../../features/chat/src/contract.ts';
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
