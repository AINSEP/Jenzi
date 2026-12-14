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

test('dry-run plans every JSON file and admits OpenCode only with its exact model', async () => {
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
  const savant = dry(...web, '--engine', 'opencode', '--model', 'subq/subq-savant-1.4');
  assert.match(savant, /opencode CLI · headed · 420s per turn/);
  assert.match(savant, /subq\/subq-savant-1\.4 \(exact; no default fallback\)/);
  assert.match(savant, /isolated eval profile only/);
  assert.throws(() => dry(...web, '--engine', 'opencode'), /requires --model subq\/subq-savant-1\.4/);
  assert.throws(() => dry(...web, '--engine', 'opencode', '--model', 'subq/other'), /requires --model/);
  assert.throws(() => dry(...web, '--engine', 'opencode', '--model', 'subq/subq-savant-1.4', '--headless'), /headed/);
  assert.throws(() => dry('--scenario', 'evals/scenarios/picker.json', '--engine', 'opencode',
    '--model', 'subq/subq-savant-1.4'), /budget\.opencode/);
  assert.throws(() => dry(...web, '--engine', 'codex', '--model', 'subq/subq-savant-1.4'), /only used for OpenCode/);
  assert.throws(() => dry(...web, ...web), /exactly one/);
  for (const other of ['claude', 'antigravity']) {
    assert.throws(() => dry(...web, '--engine', other), /Only --engine codex or opencode/);
  }
});

test('Pages discovery rejects a missing release seed, missing check or unknown check before a live turn', async () => {
  const { readFile, mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dry = file => execFileSync(process.execPath, ['evals/run.mjs', '--dry-run', '--scenario', file], { encoding: 'utf8', stdio: 'pipe' });
  const scenario = 'evals/scenarios/ship-web-pages.json';
  const summary = dry(scenario);
  assert.match(summary, /seed release/);
  assert.match(summary, /trace, files-unchanged, pages-scoped-release, pages-approved-production, pages-public-action/);
  const plan = JSON.parse(await readFile(scenario, 'utf8'));
  const [item] = plan.cases;
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-pages-discovery-'));
  const file = join(dir, 'ship-web-pages.json');
  try {
    for (const change of [{ seed: undefined }, { checks: item.checks.slice(0, -1) }, { checks: [...item.checks, 'imaginary-check'] }]) {
      await writeFile(file, JSON.stringify({ ...plan, cases: [{ ...item, ...change }] }));
      assert.throws(() => dry(file), /Missing release seed|implemented Pages checks/);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
