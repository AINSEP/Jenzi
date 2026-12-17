import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import * as shell from '@jini-ai/platform/shell';
import { createWorkspaceTerminal } from '@jenzi/terminal/server';
import { privateKeys, seedPrivateEnv } from './fixtures/private-env.mjs';
import { name, registryFixture, scratchRoot, version } from './package-registry-fixture.mjs';

const present = env => privateKeys.filter(key => Object.hasOwn(env ?? process.env, key));
const installerReceipts = [];

// Stop at the npm spawn port. No registry fetch, executable or package script is needed.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shell, async execFileBuffered(command, args, options) {
  if (command !== 'npm') return shell.execFileBuffered(command, args, options);
  installerReceipts.push({ operation: args[0], scriptsOff: args.includes('--ignore-scripts'), leaked: present(options.env) });
  return { ok: false, code: 1, stdout: '', stderr: 'Fixture stopped before install' };
} } });
const { actionFixture } = await import('./action-fixture.mjs');

test('one approved package install passes no host keys to npm', { timeout: 90_000 }, async t => {
  seedPrivateEnv(t);
  const { requests } = await registryFixture(t);
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Install boundary', platform: 'react' });
  const add = { toolId: 'workspace.add_package', input: { name, version } };
  const outcome = await fx.turn([add], id, { onApproval: () => {
    assert.deepEqual(installerReceipts, []);
    return { decision: 'approve', selections: [name] };
  } });
  assert.equal(outcome.approvals, 1);
  assert.equal(outcome.results[0].isError, true);
  assert.deepEqual(requests, []);
  assert.deepEqual(installerReceipts, [{ operation: 'install', scriptsOff: true, leaked: [] }]);
});

test('opening an authorized terminal isolates host credentials before calling the PTY adapter', async t => {
  seedPrivateEnv(t);
  await mkdir(scratchRoot, { recursive: true });
  const cwd = await mkdtemp(join(scratchRoot, 'terminal-env-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const principal = { id: 'fixture-owner', roles: ['owner'] };
  const spawns = [];
  const terminal = createWorkspaceTerminal({
    canCreate: (id, input) => id === principal.id && input.cwd === cwd && !input.shell,
    loadSpawnPty: async () => (_command, args, options) => {
      spawns.push({ args, scoped: options.cwd === cwd, leaked: present(options.env) });
      throw new Error('Fixture stopped before PTY creation');
    },
  });
  t.after(() => terminal.close());
  await terminal.toolExecutor.execute({ principal, run: { id: randomUUID() }, toolId: 'terminal.create',
    input: { cwd, resourceRef: randomUUID() } });
  assert.deepEqual(spawns, [{ args: [], scoped: true, leaked: [] }]);
});
