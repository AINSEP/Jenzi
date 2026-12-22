import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { opencodeEvalModel } from '../features/chat/src/contract.ts';
import { assertPagesPlan, releaseScenario } from './lib/pages-plan.mjs';
import { loadOpenCodePlan } from './lib/opencode-plan.js';
import { preferredModels } from './lib/engine-plan.mjs';
import { createEvalLifetime } from './lib/eval-lifetime.mjs';

const lifetime = createEvalLifetime();

const cliOptions = {
  suite: { type: 'string' },
  scenario: { type: 'string', multiple: true },
  engine: { type: 'string', multiple: true },
  model: { type: 'string' },
  headless: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
};

function selectScenario(values) {
  assert.equal(values.scenario?.length, 1, 'EVAL_SCENARIO_COUNT: Pass exactly one --scenario <file.json>');
  const [file] = values.scenario;
  assert.ok(file.endsWith('.json'), 'EVAL_SCENARIO_FORMAT: Scenarios must be JSON');
  assert.ok((values.engine?.length ?? 1) === 1,
    'EVAL_ENGINE_COUNT: Pass exactly one --engine <codex|claude|antigravity|agy|opencode>');
  const [requested] = values.engine ?? ['codex'];
  const engine = requested === 'agy' ? 'antigravity' : requested;
  assert.ok(Object.hasOwn(preferredModels, engine),
    'EVAL_ENGINE: Unsupported eval engine. Choose codex, claude, antigravity (agy) or opencode.');
  return { file, scenario: basename(file, '.json'), engine };
}

function validateEngineOptions(engine, { model, headless }) {
  if (engine === 'opencode') {
    assert.equal(model, opencodeEvalModel, `OPEN_CODE_MODEL: OpenCode requires --model ${opencodeEvalModel}`);
    assert.ok(!headless, 'OPEN_CODE_HEADED: OpenCode evals run headed on the owner’s Mac');
  } else if (engine === 'antigravity') {
    if (model !== undefined) assert.ok(/^[\w./-]{1,130}$/.test(model), 'EVAL_AGY_MODEL: Pass one exact agy model ID');
  } else assert.equal(model, undefined, 'EVAL_MODEL_ARGUMENT: --model is only used for OpenCode or Antigravity');
}

async function loadScenario({ file, scenario, engine }, values) {
  if (engine === 'opencode') return loadOpenCodePlan(file);
  const plan = JSON.parse(await readFile(file, 'utf8'));
  if (scenario === 'test-app') {
    const { checkPlan } = await import('./lib/test-app-plan.mjs');
    assert.equal(resolve(file), resolve(import.meta.dirname, 'scenarios/test-app.json'),
      'EVAL_TEST_APP_PATH: Use the checked-in Test App scenario path');
    checkPlan(plan, values);
  }
  return plan;
}

function validateCase(item, { maxTurns, pinnedAgy }) {
  assert.ok(item.id && item.turns.length >= 1 && item.turns.length <= maxTurns && item.turns.every(turn => turn.say?.trim()),
    'EVAL_CASE_TURNS: Each case needs an ID and turns with nonempty prompts within its turn limit.');
  assert.ok(item.checks.length && item.checks.includes('trace'), 'EVAL_CASE_TRACE: Each case must check its trace');
  if (pinnedAgy) assert.ok(item.turns.every(turn => !turn.model), 'EVAL_PINNED_MODEL: A pinned agy model cannot switch models');
}

function validateScenario(plan, { scenario, engine }, values) {
  const seconds = plan.budget?.[engine];
  assert.ok(Number.isSafeInteger(seconds) && seconds > 0, `EVAL_BUDGET: Expected a positive budget.${engine} in seconds`);
  assert.ok(plan.cases.length && new Set(plan.cases.map(item => item.id)).size === plan.cases.length,
    'EVAL_CASE_IDS: Expected unique cases');
  const caseRules = { maxTurns: scenario === 'test-app' ? 8 : 3, pinnedAgy: engine === 'antigravity' && Boolean(values.model) };
  for (const item of plan.cases) validateCase(item, caseRules);
  assertPagesPlan(scenario, plan.cases);
  if (scenario === releaseScenario) assert.ok(!values.headless, 'EVAL_RELEASE_HEADED: Pages release requires a human at the headed owner window');
  return seconds;
}

async function printTestAppPlan(plan) {
  const { rotation } = await import('./lib/test-app-plan.mjs');
  console.log('Dry run · test-app · antigravity → claude (Sonnet 5.5 medium) → codex CLI · headed');
  console.log('Checks · trace, test-only board review, preview captures, QR + iOS/Android, undo, restore, ZIP, fake GitHub and EAS, failed turn');
  for (const [index, turn] of plan.cases[0].turns.entries()) console.log(turn.step, rotation(index), turn.say);
}

function printOpenCodeContext() {
  console.log(`Model · ${opencodeEvalModel} (exact; no default fallback)`);
  console.log('Admission · isolated eval profile only: exact disposable profile and OpenCode data/config roots.');
  console.log('Preflight · coordinator-held steward slot and the canonical subq-lock.sh ticket-directory lock.');
  console.log('Owner Mac, one scenario file, headed browser. Normal app profiles refuse OpenCode.');
  console.log('Credential · only SUBQ_API_KEY may be scoped to the OpenCode subprocess; its value is never printed.');
}

function printEngineContext(engine, model, cases) {
  if (engine === 'codex') console.log('Check ChatGPT login and load. Prefer gpt-6.2-sol or the first concrete model.');
  if (engine === 'antigravity') console.log('Check agy sign-in. First use may register Jenzi tools in ~/.gemini.');
  if (engine === 'claude') console.log('Check Claude Code sign-in in the shell inventory.');
  if (cases.some(item => item.checks.includes('distinct-models'))) console.log('Require two distinct concrete models before the first turn.');
  else console.log('Model · ' + (model ?? preferredModels[engine]) + (engine === 'claude' ? ' · medium effort' : ''));
  console.log('Isolated Jenzi profile and ports 5820-5829. Select runtime and model in chat.');
}

function printScenarioCases(cases, engine) {
  const fallback = engine === 'opencode' ? opencodeEvalModel : 'preferred model';
  for (const item of cases) {
    console.log(item.id, item.seed ? 'seed ' + item.seed : 'new chat', item.reasoning ? item.reasoning + ' effort' : '');
    for (const turn of item.turns) console.log(' ', turn.repair ? 'Fix it' : turn.model ?? fallback, '·', turn.say);
    console.log('  Checks · ' + item.checks.join(', '));
    if (item.blocked) console.log(' ', item.blocked);
  }
}

async function printScenarioPlan(plan, { scenario, engine, model, headless, seconds }) {
  if (scenario === 'test-app') return printTestAppPlan(plan);
  console.log(`Dry run · ${scenario} · ${engine} CLI · ${headless ? 'headless' : 'headed'} · ${seconds}s per turn`);
  if (engine === 'opencode') printOpenCodeContext();
  else printEngineContext(engine, model, plan.cases);
  console.log('ADS-memory/.local-artifacts/evals/<run-id>/{trace.sqlite,result.json,report.md}');
  printScenarioCases(plan.cases, engine);
}

async function launchScenario(plan, options) {
  // Release admission precedes login, provider discovery and any credit usage.
  assert.notEqual(options.scenario, releaseScenario,
    'EVAL_RELEASE_BLOCKED: Cloudflare publication is blocked until Jini enforces project ownership at creation and upload');
  assert.ok(process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'EVAL_HOST: Real evals run only on the owner’s Mac, outside CI');
  assert.ok(loadavg()[0] <= 40, 'EVAL_LOAD: Load above 40. Refusing to start.');
  const subqCredential = options.engine === 'opencode' ? process.env.SUBQ_API_KEY : undefined;
  scrubCredentials();
  const { run } = await import('./lib/run-suite.mjs');
  await lifetime.complete(await run({ ...options, budget: plan.budget, cases: plan.cases, lifetime,
    subqCredential, subqKeySet: Boolean(subqCredential) }));
}

async function main() {
  const { values } = parseArgs({ options: cliOptions });
  if (values.suite) return suite(values);
  const selection = selectScenario(values);
  validateEngineOptions(selection.engine, values);
  const plan = await loadScenario(selection, values);
  const seconds = validateScenario(plan, selection, values);
  const options = { scenario: selection.scenario, engine: selection.engine, model: values.model,
    headless: values.headless ?? false, seconds };
  if (values['dry-run']) return printScenarioPlan(plan, options);
  await launchScenario(plan, options);
}

function scrubCredentials() {
  for (const key of Object.keys(process.env)) {
    if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete process.env[key];
  }
}

function printSuite(scenario, runtime, plan) {
  console.log('Dry run · ' + scenario + ' · ' + runtime + ' · one profile and one Chromium · ' + plan.seconds + 's per turn');
  for (const item of plan.cases) {
    const tools = item.tools.map(group => group.join(' or ')).join(', ');
    console.log(item.id + ' · ' + item.turns.length + ' turns' + (tools ? ' · ' + tools : ''));
  }
  for (const item of plan.skipped) console.log(item.id + ' · Mac or phone-QA only · ' + item.macOnly);
}

function admitSuite(runtime) {
  assert.ok(!process.env.CI && !process.env.GITHUB_ACTIONS, 'EVAL_SUITE_CI: Live suites are disabled in CI');
  // The pinned runtime has no external-driver adapter or jini-driver binary.
  // Refuse before creating a profile, opening Chromium or falling back to Codex CLI.
  if (runtime === 'external-driver') throw new Error('EVAL_SUITE_RUNTIME: external-driver runtime not installed');
  assert.ok(process.platform === 'darwin', 'EVAL_SUITE_HOST: Live suites require the owner’s Mac');
  assert.ok(loadavg()[0] <= 40, 'EVAL_LOAD: Load above 40. Refusing to start.');
  scrubCredentials();
}

async function suite(values) {
  assert.ok(!values.scenario && !values.engine && !values.model, 'EVAL_SUITE_ARGUMENTS: --suite selects its own runtime');
  const { readSuite } = await import('./lib/session-suite.mjs');
  const plan = await readSuite(values.suite, { cloud: process.platform === 'linux',
    handsets: !values.headless && process.env.JENZI_EVAL_HANDSETS === '1' && Boolean(process.stdin.isTTY) });
  const scenario = basename(values.suite, '.json');
  const runtime = process.env.JINI_EXTERNAL_DRIVER === '1' ? 'external-driver' : 'codex';
  if (values['dry-run']) return printSuite(scenario, runtime, plan);
  admitSuite(runtime);
  const { runSharedSuite } = await import('./lib/session-runner.mjs');
  process.exit(await runSharedSuite({ scenario, plan, engine: runtime, headless: values.headless ?? false }));
}

try { await main(); }
catch (error) {
  const message = error.message;
  console.error(/^[A-Z][A-Z0-9_]+:/.test(message) ? message : 'EVAL_CLI: ' + message);
  process.exitCode = 1;
}
