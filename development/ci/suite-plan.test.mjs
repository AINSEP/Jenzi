import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSuite } from './suite-plan.mjs';

test('CI suite ignores evals on every shard', () => {
  const files = planSuite(3).flatMap(shard => shard.files);
  assert.ok(files.includes('apps/shell/e2e/sqlite-trace.test.mjs'));
  assert.ok(files.includes('development/ci/suite-plan.test.mjs'));
  const probe = planSuite(1, ['apps/shell/e2e/fixture.test.mjs', 'evals/e2e/live.test.mjs',
    'evals/run.mjs', 'evals/lib/chat-check.selftest.mjs', 'evals/scenarios/web-react.json', 'evals/live.eval.mjs']);
  assert.deepEqual(probe[0].files, ['apps/shell/e2e/fixture.test.mjs']);
  assert.deepEqual(files.filter(file => file.startsWith('evals/')), []);
});

test('dry-run plans every JSON file and accepts only one scenario with Codex', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readdirSync } = await import('node:fs');
  const dry = (...args) => execFileSync(process.execPath, ['evals/run.mjs', '--dry-run', ...args],
    { encoding: 'utf8', stdio: 'pipe' });
  const scenarios = readdirSync('evals/scenarios').filter(name => name.endsWith('.json'));
  assert.ok(scenarios.includes('picker.json'));
  for (const name of scenarios) {
    const output = dry('--scenario', 'evals/scenarios/' + name);
    assert.match(output, /codex CLI · headed/);
    assert.match(output, /Checks · trace/);
  }
  const web = ['--scenario', 'evals/scenarios/web-react.json'];
  assert.match(dry(...web, '--engine', 'codex'), /add-item/);
  assert.throws(() => dry(...web, ...web), /exactly one/);
  for (const other of ['claude', 'antigravity']) {
    assert.throws(() => dry(...web, '--engine', other), /Only --engine codex/);
  }
});
