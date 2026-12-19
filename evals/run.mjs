import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { opencodeEvalModel } from '../features/chat/src/contract.ts';
import { assertPagesPlan, releaseScenario } from './lib/pages-plan.mjs';
import { assertOpenCodePlan } from './lib/opencode-plan.js';
import { preferredModels } from './lib/engine-plan.mjs';

async function main() {
  const { values } = parseArgs({ options: {
    suite: { type: 'string' },
    scenario: { type: 'string', multiple: true },
    engine: { type: 'string', multiple: true },
    model: { type: 'string' },
    headless: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  } });
  if (values.suite) return suite(values);
  assert.equal(values.scenario?.length, 1, 'Pass exactly one --scenario <file.json>');
  const [file] = values.scenario;
  assert.ok(file.endsWith('.json'), 'Scenarios must be JSON');
  assert.ok((values.engine?.length ?? 1) === 1, 'Pass exactly one --engine <codex|claude|antigravity|agy|opencode>');
  const [requested] = values.engine ?? ['codex'];
  const engine = requested === 'agy' ? 'antigravity' : requested;
  assert.ok(Object.hasOwn(preferredModels, engine), 'Unsupported eval engine. Choose codex, claude, antigravity (agy) or opencode.');
  if (engine === 'opencode') {
    assert.equal(values.model, opencodeEvalModel, `OpenCode requires --model ${opencodeEvalModel}`);
    assert.ok(!values.headless, 'OpenCode evals run headed on the owner’s Mac');
  } else if (engine === 'antigravity') {
    if (values.model !== undefined) assert.ok(/^[\w./-]{1,130}$/.test(values.model), 'Pass one exact agy model ID');
  } else assert.equal(values.model, undefined, '--model is only used for OpenCode or Antigravity');
  const plan = JSON.parse(await readFile(file, 'utf8'));
  const scenario = basename(file, '.json');
  const testApp = scenario === 'test-app';
  if (testApp) {
    const { checkPlan } = await import('./lib/test-app-plan.mjs');
    assert.equal(resolve(file), resolve(import.meta.dirname, 'scenarios/test-app.json'), 'Use the checked-in Test App scenario path');
    checkPlan(plan, values);
  }
  const seconds = plan.budget?.[engine];
  assert.ok(Number.isSafeInteger(seconds) && seconds > 0, `Expected a positive budget.${engine} in seconds`);
  assert.ok(plan.cases.length && new Set(plan.cases.map(c => c.id)).size === plan.cases.length, 'Expected unique cases');
  for (const item of plan.cases) {
    assert.ok(item.id && item.turns.length >= 1 && item.turns.length <= (testApp ? 8 : 3) && item.turns.every(t => t.say?.trim()));
    assert.ok(item.checks.length && item.checks.includes('trace'), 'Each case must check its trace');
    if (engine === 'antigravity' && values.model) assert.ok(item.turns.every(turn => !turn.model), 'A pinned agy model cannot switch models');
  }
  assertPagesPlan(scenario, plan.cases);
  if (scenario === releaseScenario) assert.ok(!values.headless, 'Pages release requires a human at the headed owner window');
  // OpenCode is bound to the one checked-in case. Per-turn model or effort
  // changes are not part of that admission.
  if (engine === 'opencode') {
    assertOpenCodePlan({ scenario, cases: plan.cases });
    assert.ok(plan.cases.every(item => !item.reasoning && item.turns.every(turn => !turn.model && !turn.reasoning)),
      'OpenCode evals do not support per-turn model or effort switching');
  }
  const headless = values.headless ?? false;
  if (values['dry-run']) {
    if (testApp) {
      const { rotation } = await import('./lib/test-app-plan.mjs');
      console.log('Dry run · test-app · antigravity → claude (Sonnet 5.5 medium) → codex CLI · headed');
      console.log('Checks · trace, test-only board review, preview captures, QR + iOS/Android, undo, restore, ZIP, fake GitHub and EAS, failed turn');
      for (const [index, turn] of plan.cases[0].turns.entries()) console.log(turn.step, rotation(index), turn.say);
      return;
    }
    console.log(`Dry run · ${scenario} · ${engine} CLI · ${headless ? 'headless' : 'headed'} · ${seconds}s per turn`);
    if (engine === 'opencode') {
      console.log(`Model · ${opencodeEvalModel} (exact; no default fallback)`);
      console.log('Admission · isolated eval profile only: exact disposable profile and OpenCode data/config roots.');
      console.log('Preflight · coordinator-held steward slot and the canonical subq-lock.sh ticket-directory lock.');
      console.log('Owner Mac, one scenario file, headed browser. Normal app profiles refuse OpenCode.');
      console.log('Credential · only SUBQ_API_KEY may be scoped to the OpenCode subprocess; its value is never printed.');
    } else {
      if (engine === 'codex') console.log('Check ChatGPT login and load. Prefer gpt-6.2-sol or the first concrete model.');
      if (engine === 'antigravity') console.log('Check agy sign-in. First use may register Jenzi tools in ~/.gemini.');
      if (engine === 'claude') console.log('Check Claude Code sign-in in the shell inventory.');
      if (plan.cases.some(item => item.checks.includes('distinct-models'))) console.log('Require two distinct concrete models before the first turn.');
      else console.log('Model · ' + (values.model ?? preferredModels[engine]) + (engine === 'claude' ? ' · medium effort' : ''));
      console.log('Isolated Jenzi profile and ports 5820-5829. Select runtime and model in chat.');
    }
    console.log('ADS-memory/.local-artifacts/evals/<run-id>/{trace.sqlite,result.json,report.md}');
    for (const item of plan.cases) {
      console.log(item.id, item.seed ? 'seed ' + item.seed : 'new chat', item.reasoning ? item.reasoning + ' effort' : '');
      for (const turn of item.turns) console.log(' ', turn.repair ? 'Fix it' : turn.model
        ?? (engine === 'opencode' ? opencodeEvalModel : 'preferred model'), '·', turn.say);
      console.log('  Checks · ' + item.checks.join(', '));
      if (item.blocked) console.log(' ', item.blocked);
    }
    return;
  }
  // Reject before login, provider discovery or consuming model credits. Remove only with the guarded Jini target.
  assert.notEqual(scenario, releaseScenario, 'Cloudflare publication is blocked until Jini enforces project ownership at creation and upload');
  assert.ok(process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'Real evals run only on the owner’s Mac, outside CI');
  assert.ok(loadavg()[0] <= 40, 'Load above 40. Refusing to start.');
  // Capture the one allowlisted SubQ credential before the normal scrub. The
  // suite hands it to the admitted OpenCode subprocess only; it is never logged.
  const subqCredential = engine === 'opencode' ? process.env.SUBQ_API_KEY : undefined;
  scrubCredentials();
  const { run } = await import('./lib/run-suite.mjs');
  process.exit(await run({ scenario, engine, headless, seconds, budget: plan.budget, cases: plan.cases, model: values.model,
    subqCredential, subqKeySet: Boolean(subqCredential) }));
}

function scrubCredentials() {
  for (const key of Object.keys(process.env)) {
    if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete process.env[key];
  }
}

function printSuite(scenario, runtime, plan) {
  console.log('Dry run · ' + scenario + ' · ' + runtime + ' · one profile and one Chromium · ' + plan.seconds + 's per turn');
  for (const item of plan.cases) console.log(item.id + ' · ' + item.turns.length + ' turns · ' + item.tools.map(group => group.join(' or ')).join(', '));
  for (const item of plan.skipped) console.log(item.id + ' · Mac or phone-QA only · ' + item.macOnly);
}

function admitSuite(runtime) {
  assert.ok(!process.env.CI && !process.env.GITHUB_ACTIONS, 'Live suites are disabled in CI');
  // The pinned runtime has no external-driver adapter or jini-driver binary.
  // Refuse before creating a profile, opening Chromium or falling back to Codex CLI.
  if (runtime === 'external-driver') throw new Error('external-driver runtime not installed');
  assert.ok(process.platform === 'darwin', 'Live suites require the owner’s Mac');
  assert.ok(loadavg()[0] <= 40, 'Load above 40. Refusing to start.');
  scrubCredentials();
}

async function suite(values) {
  assert.ok(!values.scenario && !values.engine && !values.model, '--suite selects its own runtime');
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
catch (error) { console.error(error.message); process.exitCode = 1; }
