import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isE2E, laneFile, lanes, planSuite } from './suite-plan.mjs';

test('every browser test file has a job that runs it', () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(isE2E)
    .filter(file => !file.startsWith('evals/'));
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const inLanes = Object.values(lanes).flatMap(lane => Object.keys(lane).map(laneFile));
  for (const file of inLanes) assert.ok(tracked.includes(file), 'A lane names a missing file: ' + file);
  for (const lane of Object.keys(lanes)) assert.match(workflow, new RegExp('run-suite\\.mjs ' + lane), lane + ' has no job');
  const planned = new Set([...planSuite(5).flatMap(shard => shard.files), ...inLanes]);
  const elsewhere = tracked.filter(file => !planned.has(file));
  assert.deepEqual(elsewhere, ['apps/shell/e2e/sidebar-reorder.test.mjs']);
  assert.ok(workflow.includes('node --test ' + elsewhere[0]));
});

test('CI suite ignores evals on every shard', () => {
  const files = planSuite(3).flatMap(shard => shard.files);
  const current = planSuite(4);
  assert.equal(current.length, 4);
  const planned = current.flatMap(shard => shard.files);
  assert.deepEqual(planned.sort(), files.sort(), 'Changing the shard count must preserve every suite file');
  assert.equal(new Set(planned).size, planned.length, 'Each file must belong to just one shard');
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
  // Shared-session suites live in evals/suites/: they use one turn budget, not budget.<engine>.
  assert.match(dry('--suite', 'evals/suites/one-session.json'), /one profile and one Chromium · 420s per turn/);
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
    '--model', 'subq/subq-savant-1.4'), /OPEN_CODE_PLAN_PATH/);
  assert.throws(() => dry(...web, '--engine', 'codex', '--model', 'subq/subq-savant-1.4'), /only used for OpenCode or Antigravity/);
  assert.throws(() => dry(...web, ...web), /exactly one/);
  for (const engine of ['claude', 'antigravity', 'agy']) {
    const output = dry(...web, '--engine', engine);
    assert.match(output, engine === 'claude' ? /claude CLI .*claude-sonnet-5-5.*medium/s : /antigravity CLI .*Gemini 4 Neon \(High\)/s);
    assert.doesNotMatch(output, /ChatGPT login/);
  }
  assert.throws(() => dry(...web, '--engine', 'claude', '--model', 'other'), /only used for OpenCode or Antigravity/);
  assert.match(dry(...web, '--engine', 'agy', '--model', 'native-model-id'), /native-model-id/);
  assert.throws(() => dry('--scenario', 'evals/scenarios/picker.json', '--engine', 'agy', '--model', 'fixed'), /switch/);
  for (const engine of ['claude', 'antigravity']) {
    for (const scenario of ['picker', 'phone-expo', 'both', 'create-and-edit', 'create-and-add-face']) {
      const output = dry('--scenario', 'evals/scenarios/' + scenario + '.json', '--engine', engine);
      assert.match(output, new RegExp(engine + ' CLI · headed'));
      if (scenario === 'picker') assert.match(output, /distinct-models/);
      if (scenario === 'create-and-add-face') assert.match(output, /added-phone, preview, preserved-web-heading, ios-bundle, android-bundle/);
    }
  }
  assert.throws(() => dry(...web, '--engine', 'gemini'), /Unsupported eval engine/);
  assert.throws(() => dry(...web, '--engine', 'claude', '--engine', 'agy'), /exactly one/);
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


test('OpenCode CLI requires the reviewed plan source', async t => {
  const { copyFile, mkdtemp, rm } = await import('node:fs/promises');
  const { spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-plan-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'web-react.json');
  await copyFile('evals/scenarios/web-react.json', file);
  const result = spawnSync(process.execPath, ['evals/run.mjs', '--scenario', file,
    '--engine', 'opencode', '--model', 'subq/subq-savant-1.4'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OPEN_CODE_PLAN_PATH/);
  assert.equal(result.stdout, '');
});

test('eval CLI meets the complexity ceiling', async t => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-cli-lint-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = join(dir, 'oxlint.json');
  await writeFile(config, JSON.stringify({ rules: { complexity: ['error', { max: 10 }] } }));
  const result = spawnSync('node_modules/.bin/oxlint', ['-c', config, '--format', 'json', 'evals/run.mjs'], {
    cwd: new URL('../..', import.meta.url), encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).number_of_files, 1);
});

test('eval CLI diagnoses duplicate engines before launch', async () => {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, ['evals/run.mjs', '--scenario', 'evals/scenarios/web-react.json',
    '--engine', 'codex', '--engine', 'codex'], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /EVAL_ENGINE_COUNT: Pass exactly one --engine/);
});
