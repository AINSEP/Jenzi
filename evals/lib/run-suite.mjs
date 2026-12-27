import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import { evalProfilePrefix, opencodeEvalModel } from '../../features/chat/src/contract.ts';
import { watchdogDisposition } from '../../features/chat/src/server/native-cleanup.ts';
import { assertOpenCodePlan } from './opencode-plan.js';
import { planSelections, preferredModels } from './engine-plan.mjs';
import { readOpenCodeReceipt, ReceiptError, resolveReceiptSession } from './opencode-receipt.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startShell } from '../../apps/shell/server/start.mjs';
import { restrictAgentAccess } from './agent-access.mjs';
import { shellTools } from '../../apps/shell/e2e/shell-tools.mjs';
import { profileGuidance, unsealDirs } from '../../apps/shell/e2e/sealed-guidance.mjs';
import { bounded, pendingPickerRepair, pick, sendTurn, startCheck, waitForPersistedSelection, watchApprovals } from './chat-check.mjs';
import { guidanceTurns, observeGuidance } from './guidance.mjs';
import { observePhoneSetup } from './phone-setup.mjs';
import { captureOriginalWeb, checkpoint, verifyHistory } from './journey.mjs';
import { checkpointSharedFaces } from './shared-faces.mjs';
import { checkCase, phoneCheckpoint, prepare } from './checks.mjs';
import { failureStatus, report, savedError } from './report.mjs';
import { openTrace } from './trace.mjs';
import { answerFileReview, beforeEverydayTurn, checkEverydayTurn, prepareEveryday } from './everyday-work.mjs';

const shellRequire = createRequire(new URL('../../apps/shell/package.json', import.meta.url));
const { execFileBuffered } = shellRequire('@jini-ai/platform/shell');

async function waitForCapacity() {
  if (loadavg()[0] <= 40) return;
  console.log('Load above 40. Pausing before the next case.');
  await new Promise(resolve => {
    const timer = setInterval(() => {
      if (loadavg()[0] <= 40) { clearInterval(timer); resolve(); }
    }, 10_000);
  });
}

export { preferredOption } from './engine-plan.mjs';

async function saveTurnSelection({ page, engine, result }, selection, repick) {
  const persisted = repick ? await pick(page, selection) : await waitForPersistedSelection(page, selection);
  const effort = persisted.localCli.reasoningByAgentId?.[engine];
  if (effort) selection.reasoning = effort;
  result.evidence.push('Admission · ' + engine + '/' + persisted.localCli.modelByAgentId[engine]
    + (effort ? ' · ' + effort : '') + ' persisted in the isolated profile');
}

async function exerciseTurn(context, { turn, selection, delayed, guidance, index, snapshots, afterSend }) {
  const { page, seconds, trace, result } = context;
  if (!delayed) await saveTurnSelection(context, selection, index === 0 || Boolean(turn.model) || snapshots.length > 0);
  if (result.turns !== undefined) result.turns++;
  const send = () => sendTurn({ page, turn, selection, seconds, trace, afterSend });
  if (delayed) return pendingPickerRepair(page, selection, send);
  return guidance ? observeGuidance(send) : send();
}

async function recordModelReceipt(context, last) {
  const { result } = context;
  result.evidence.push('Spawn · OpenCode turn settled with its native child joined');
  const conversationId = (last.input?.id ?? 'jenzi') + '/' + last.input?.threadId;
  try {
    const nativeSessionId = await resolveReceiptSession({ events: last.events, profile: context.profile, conversationId });
    if (!nativeSessionId) throw new ReceiptError('missing_native_session_id', 'The run did not expose an exact OpenCode session ID.');
    // sendTurn resolved only after the attempt joined its child, so the DB
    // is read after confirmed native exit.
    const receipt = readOpenCodeReceipt({ dataRoot: join(context.profile, 'opencode-data'),
      dbPath: process.env.JENZI_EVAL_OPENCODE_DB, nativeSessionId, shutdownConfirmed: true,
      runInterval: { start: last.startedAt, end: last.endedAt } });
    result.evidence.push('Model receipt · ' + receipt.assistants + ' assistant rows · '
      + receipt.userParents + ' user parent · ' + receipt.observedOutput + ' with output · '
      + receipt.provider + '/' + receipt.model);
  } catch (error) {
    // Keep the independent app behavior observable even when the receipt is not.
    const failure = error instanceof ReceiptError ? error
      : new ReceiptError('receipt_unavailable', 'The OpenCode model receipt could not be read.');
    result.receiptError = failure.message;
    result.evidence.push('Model receipt · ' + failure.code);
  }
}

async function checkpointTurn(context, turn, snapshots) {
  const current = await checkpoint(context, turn, snapshots.at(-1));
  snapshots.push(current);
  if (context.item.checks.includes('phone-start-and-revision')) {
    current.checkedPhone = await phoneCheckpoint(context, current, snapshots.length === 1);
  }
  await verifyHistory(context, snapshots);
}

async function prepareCase(context) {
  const { item } = context;
  if (item.checks.includes('ios-bundle')) observePhoneSetup(context);
  const before = await prepare(context, item.seed);
  const everyday = item.checks.includes('everyday-work');
  if (everyday) await prepareEveryday(context, before);
  return { before, everyday };
}

async function runPrompt(context, { before, everyday, turns, ...options }) {
  const { turn } = options;
  if (everyday) await beforeEverydayTurn(context, turn, turns);
  const afterSend = everyday && turn.review ? () => answerFileReview(context, before, turn.review) : undefined;
  const finished = await exerciseTurn(context, { ...options, afterSend });
  if (everyday) finished.prompt = turn.say;
  turns.push(finished);
  if (everyday) await checkEverydayTurn(context, before, finished, turns, turn);
  return finished;
}

async function captureFaceCheckpoint(context, turn, index, before) {
  const { checks } = context.item;
  // Capture each saved revision before the next turn can rewrite it.
  if (checks.includes('shared-faces')) return checkpointSharedFaces(context, turn, index, before);
  if (checks.includes('added-phone') && index === 0) return captureOriginalWeb(context, turn);
  return before;
}

export async function exercise(context) {
  const { item, engine, agents, result } = context;
  const selections = planSelections({ engine, agents, item, requestedModel: context.requestedModel });
  const prepared = await prepareCase(context);
  const { everyday } = prepared;
  let { before } = prepared;
  const turns = [];
  const snapshots = [];
  const guidance = item.checks.includes('pinned-guidance');
  const delayed = item.checks.includes('repair-picker-committed');
  const prompts = guidance ? await guidanceTurns(item.turns, context.scratch) : item.turns;
  for (const [index, turn] of prompts.entries()) {
    const finished = await runPrompt(context, {
      before, everyday, turns, turn, selection: selections[index], delayed, guidance, index, snapshots,
    });
    if (engine === 'opencode') await recordModelReceipt(context, finished);
    before = await captureFaceCheckpoint(context, finished, index, before);
    if (item.checks.includes('created-filled-landed')) await checkpointTurn(context, finished, snapshots);
  }
  await checkCase({ ...context, before, turns, snapshots });
  if (result.receiptError) assert.fail(result.receiptError);
}

export async function teardownCase({ check, shell, removeScratch }) {
  const errors = [];
  async function step(label, close) {
    try { await close(); }
    catch (error) { errors.push(label + ' · ' + String(error?.message ?? error).slice(0, 600)); }
  }
  // Closing the page cancels its streaming phone lease. Let the shell drain
  // before removing its files, even if Playwright failed to close cleanly.
  try {
    await step('Browser', () => bounded(async () => check?.close({ keepWatchdog: true }), 20_000, 'Browser shutdown'));
    let shellFailed = false;
    const draining = Promise.resolve().then(() => shell?.close()).catch(error => {
      shellFailed = true;
      errors.push('EVAL_SHELL_DRAIN: ' + String(error?.message ?? error).slice(0, 600));
    });
    await step('Shell', () => bounded(() => draining, 20_000, 'Shell shutdown'));
    await draining;
    if (!shellFailed) await step('Scratch', () => bounded(removeScratch, 20_000, 'Scratch cleanup'));
  } finally { check?.disarm?.(); }
  return errors;
}

function caseResult(run, item, options) {
  const result = { id: item.id, status: 'fail', checked: [], evidence: [], warnings: [], approvals: [], runs: [], incidents: [] };
  if (options.engine === 'opencode') {
    result.evidence.push('CLI · OpenCode ' + (run.cliVersion || 'unknown'));
    result.evidence.push('SubQ credential · ' + (options.subqKeySet ? 'set' : 'missing'));
  }
  run.cases.push(result);
  return result;
}

function finish({ dir, run, result, trace, item, engine, started }, error) {
  result.ms = Date.now() - started;
  let runs = [], errors = [];
  try { ({ runs, errors } = trace.since({ run: 0, error: 0 })); }
  catch (readError) { error ??= readError; }
  result.runs = runs;
  result.incidents = [...new Set([...errors.map(row => row.error_id),
    ...String(error?.message).matchAll(/ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/g).map(match => match[0])])];
  if (error) {
    result.error = savedError(error);
    result.status = failureStatus(item, engine, [error.message, ...errors.map(e => e.message), ...runs.map(r => r.error_message)].join('\n'));
  } else result.status = result.unverified?.length ? 'unverified' : 'pass';
  if (result.cleanupErrors?.length) {
    result.status = 'fail';
    result.error ??= 'EVAL_CLEANUP: Infrastructure cleanup failed.';
  }
  try { report(dir, run, result); }
  finally { trace.close(); }
}

// jini-first: glue — share Jenzi's termination record and case report across both completion paths.
export function createCaseFinalizer({ shutdown, failure, ...context }) {
  let pending;
  return browser => pending ??= Promise.resolve().then(async () => {
    const { result } = context;
    result.cleanupErrors = await shutdown(browser);
    const disposition = watchdogDisposition(result.cleanupErrors);
    try { finish(context, failure()); }
    catch (error) { if (!('hold' in disposition)) throw error; }
    return disposition;
  });
}

const profileVariables = ['JENZI_EVAL_PROFILE_ROOT'];

function restoreCaseEnvironment(previous) {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function removeCaseScratch(scratch) {
  const profile = join(scratch, 'profile');
  const hash = createHash('sha256').update(profile).digest('hex').slice(0, 24);
  await rm(join(homedir(), '.jenzi-agent-' + hash), { recursive: true, force: true });
  await unsealDirs({ root: profileGuidance({ profile }) });
  await rm(scratch, { recursive: true, force: true });
}

async function shutdownCase(dir, item, state, browser) {
  const { scratch, shell, shellStarting } = state;
  const fallback = browser && { close: async () => { await browser.close().catch(() => {}); } };
  const errors = await teardownCase({ check: state.check ?? fallback, shell, async removeScratch() {
    if (scratch && !shellStarting) await removeCaseScratch(scratch);
  } });
  if (shellStarting) errors.push('EVAL_TERMINATION_UNCONFIRMED: Shell startup was still pending.');
  try {
    await writeFile(join(dir, 'termination.json'),
      JSON.stringify({ case: item.id, confirmed: errors.length === 0, errors }, null, 2) + '\n');
  } catch (error) {
    errors.push('EVAL_TERMINATION_RECORD: ' + String(error?.message ?? error).slice(0, 300));
  }
  return errors;
}

async function configureCaseProfile(profile, { engine, scenario, trace }) {
  if (engine === 'opencode') {
    process.env.JENZI_EVAL_PROFILE_ROOT = profile;
  }
  Object.assign(process.env, { JENZI_PORT: '5820', JENZI_PORT_RANGE: '5820-5829', JENZI_CDP_PORT: 'off',
    JENZI_SHELL_DATA_DIR: profile, JENZI_TRACE_SQLITE: trace, JENZI_TRACE_SCENARIO: scenario });
}

async function launchCaseShell(state, options) {
  if (state.watchdogFired) throw state.failure;
  state.shellStarting = true;
  try { state.shell = await startShell(options); }
  finally { state.shellStarting = false; }
  if (state.watchdogFired) throw state.failure;
  return state.shell;
}

async function executeCase({ state, run, item, options, scenario, result, trace }) {
  const { engine, model, seconds, engineCredentials } = options;
  state.check.arm(seconds * item.turns.length + 480);
  const scratch = state.scratch = await mkdtemp(join(tmpdir(), evalProfilePrefix));
  const profile = join(scratch, 'profile');
  await configureCaseProfile(profile, { engine, scenario, trace: run.trace });
  const testApp = run.scenario === 'test-app'
    ? await (await import('./test-app.mjs')).testAppFixture({ profile, scratch, item }) : undefined;
  const shell = await launchCaseShell(state, { engineCredentials, scopedWorkspace: true, ...testApp?.options });
  const { call, request } = shellTools(shell);
  const agents = await call('agent.inventory', {});
  await restrictAgentAccess({ call, agents, engine });
  const page = await state.check.page();
  await bindShellSession(page.context(), shell);
  const context = { item, result, engine, agents, requestedModel: model, page, call, request, url: shell.url, trace, profile, scratch, seconds };
  await Promise.race([
    watchApprovals(page, result.approvals, { humanRelease: item.seed === 'release' }),
    testApp ? testApp.exercise(context) : exercise(context),
  ]);
}

async function runCase(dir, run, item, options) {
  const started = Date.now();
  const scenario = run.scenario + '/' + item.id;
  const trace = openTrace(run.trace, scenario);
  const result = caseResult(run, item, options);
  const state = {};
  const previous = profileVariables.map(key => [key, process.env[key]]);
  const finalize = createCaseFinalizer({ dir, run, result, trace, item, engine: options.engine, started,
    shutdown: browser => shutdownCase(dir, item, state, browser), failure: () => state.failure });
  try {
    state.check = await startCheck({ headless: options.headless, lifetime: options.lifetime, onWarning(message) {
      result.warnings.push(message);
      console.warn(item.id, message);
    }, onWatchdog: ({ browser } = {}) => {
      state.watchdogFired = true;
      state.failure ??= new Error('EVAL_WATCHDOG: The eval exceeded its hard deadline.');
      return bounded(() => finalize(browser), 65_000, 'Eval watchdog cleanup');
    } });
    await executeCase({ state, run, item, options, scenario, result, trace });
  } catch (error) { state.failure ??= error; }
  try { return await finalize(); }
  finally { restoreCaseEnvironment(previous); }
}

async function verifyTestAppPlan(options) {
  const { checkPlan } = await import('./test-app-plan.mjs');
  assert.equal(options.engine, 'codex', 'EVAL_TEST_APP_ENGINE: Test App includes the Codex login preflight.');
  assert.equal(options.seconds, options.budget?.codex, 'EVAL_TEST_APP_BUDGET: Use the reviewed Test App turn budget.');
  checkPlan({ cases: options.cases, budget: options.budget },
    { headless: options.headless, model: options.model });
}

async function preflightOpenCode(options) {
  assert.equal(options.model, opencodeEvalModel, `OPEN_CODE_MODEL: OpenCode evals require the exact model ${opencodeEvalModel}`);
  assert.equal(options.headless, false, 'OPEN_CODE_HEADED: OpenCode evals run headed only');
  assertOpenCodePlan({ scenario: options.scenario, budget: options.budget, cases: options.cases });
  assert.equal(options.seconds, options.budget.opencode, 'OPEN_CODE_PLAN_BUDGET: Use the reviewed OpenCode turn budget.');
  const version = await execFileBuffered(process.env.OPENCODE_BIN || 'opencode', ['--version'], { timeout: 10_000 });
  assert.ok(version.ok, 'OPEN_CODE_CLI: Install the OpenCode CLI on the owner’s Mac before a live OpenCode eval.');
  const engineCredentials = options.subqCredential ? { SUBQ_API_KEY: options.subqCredential } : undefined;
  return { engineCredentials, cliVersion: version.stdout.trim().slice(0, 120) };
}

async function preflightSuite(options) {
  assert.ok(Object.hasOwn(preferredModels, options.engine) && process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'EVAL_HOST: Only the owner’s Mac can run these evals.');
  if (options.scenario === 'test-app') await verifyTestAppPlan(options);
  if (options.engine === 'opencode') return preflightOpenCode(options);
  if (options.engine === 'codex') {
    const status = await execFileBuffered(process.env.CODEX_BIN || 'codex', ['login', 'status'], { timeout: 10_000 });
    assert.ok(status.ok && /logged in using ChatGPT/i.test(status.stdout + status.stderr),
      'EVAL_CODEX_LOGIN: Sign in to the Codex CLI with ChatGPT on the owner’s Mac. API key logins are unsupported.');
  }
  return { cliVersion: '' };
}

export async function run(options) {
  const { engineCredentials, cliVersion } = await preflightSuite(options);
  const root = resolve(import.meta.dirname, '../../ADS-memory/.local-artifacts/evals');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, new Date().toISOString().replaceAll(':', '-') + '-'));
  const run = { scenario: options.scenario, engine: options.scenario === 'test-app' ? 'antigravity → claude → codex' : options.engine,
    trace: join(dir, 'trace.sqlite'), cliVersion, cases: [] };
  console.log('Results:', dir);
  for (const item of options.cases) {
    if (run.cases.length) {
      await waitForCapacity();
    }
    const disposition = await runCase(dir, run, item, { ...options, engineCredentials });
    if ('hold' in disposition) return disposition;
  }
  return { exit: run.cases.some(c => c.status === 'fail') ? 1 : run.cases.some(c => c.status !== 'pass') ? 2 : 0 };
}
