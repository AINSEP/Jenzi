import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import { opencodeEvalModel } from '../../features/chat/src/contract.ts';
import { acquireEvalAdmission } from './subq-lock.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startShell } from '../../apps/shell/server/start.mjs';
import { shellTools } from '../../apps/shell/e2e/shell-tools.mjs';
import { profileGuidance, unsealDirs } from '../../apps/shell/e2e/sealed-guidance.mjs';
import { bounded, pendingPickerRepair, pick, sendTurn, startCheck, watchApprovals } from './chat-check.mjs';
import { guidanceTurns, observeGuidance } from './guidance.mjs';
import { checkpoint, verifyHistory } from './journey.mjs';
import { checkCase, phoneCheckpoint, prepare } from './checks.mjs';
import { failureStatus, report } from './report.mjs';
import { observedModelReceipts, openTrace } from './trace.mjs';

const shellRequire = createRequire(new URL('../../apps/shell/package.json', import.meta.url));
const { execFileBuffered } = shellRequire('@jini-ai/platform/shell');
const { concreteModelOptions } = shellRequire('@jini-ai/agent-runtime/model-selection');

async function waitForCapacity() {
  if (loadavg()[0] <= 40) return;
  console.log('Load above 40. Pausing before the next case.');
  await new Promise(resolve => {
    const timer = setInterval(() => {
      if (loadavg()[0] <= 40) { clearInterval(timer); resolve(); }
    }, 10_000);
  });
}

async function inventory(call, engine) {
  const agents = await call('agent.inventory', {});
  const agent = agents.find(a => a.id === engine);
  assert.ok(agent?.available, `${engine} is unavailable in Jenzi`);
  const models = concreteModelOptions(agent);
  assert.ok(models.length, `No concrete models for ${engine} in the UI picker`);
  // OpenCode has no default fallback: the picker must offer Savant's exact ID.
  if (engine === 'opencode') assert.ok(models.some(({ id }) => id === opencodeEvalModel),
    `The OpenCode picker does not offer the exact eval model ${opencodeEvalModel}`);
  return models;
}

export async function exercise(context) {
  const { item, page, engine, models, seconds, trace, result } = context;
  const before = await prepare(context, item.seed);
  const turns = [];
  const snapshots = [];
  const guidance = item.checks.includes('pinned-guidance');
  const prompts = guidance ? await guidanceTurns(item.turns, context.scratch) : item.turns;
  for (const turn of prompts) {
    const preferred = engine === 'opencode' ? models.find(option => option.id === opencodeEvalModel)
      : models.find(option => option.id === 'gpt-6.2-sol') ?? models[0];
    const option = turn.model === 'second' ? models[1] : turn.model === 'first' ? models[0] : preferred;
    assert.ok(option, 'The picker did not offer a second concrete model');
    const selection = { engine, model: option.id, models, reasoning: item.reasoning };
    const delay = item.checks.includes('repair-picker-committed');
    if (!delay && (!turns.length || turn.model || snapshots.length)) {
      const persisted = await pick(page, selection);
      if (engine === 'opencode' && persisted) {
        result.evidence.push('Picker persisted · ' + engine + '/' + persisted.localCli?.modelByAgentId?.[engine]);
      }
    }
    const send = () => sendTurn({ page, turn, selection, seconds, trace });
    turns.push(delay ? await pendingPickerRepair(page, selection, send)
      : guidance ? await observeGuidance(send) : await send());
    if (engine === 'opencode') {
      const observed = [...new Set(observedModelReceipts(turns.at(-1).events).map(receipt => receipt.model))];
      result.evidence.push('Observed model · ' + (observed.join(', ') || 'missing'));
    }
    if (item.checks.includes('created-filled-landed')) {
      const current = await checkpoint(context, turns.at(-1), snapshots.at(-1));
      snapshots.push(current);
      // Keep the first checked session alive across the app-chat edit.
      if (item.checks.includes('phone-start-and-revision')) {
        current.checkedPhone = await phoneCheckpoint(context, current, snapshots.length === 1);
      }
      await verifyHistory(context, snapshots);
    }
  }
  await checkCase({ ...context, before, turns, snapshots });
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
    await step('Browser', () => check?.close({ keepWatchdog: true }));
    await step('Shell', () => bounded(async () => shell?.close(), 20_000, 'Shell shutdown'));
    await step('Scratch', () => bounded(removeScratch, 20_000, 'Scratch cleanup'));
  } finally { check?.disarm?.(); }
  return errors;
}

async function runCase(dir, run, item, { headless, seconds, engine, admission, engineCredentials, subqKeySet }) {
  const started = Date.now();
  const scenario = run.scenario + '/' + item.id;
  const trace = openTrace(run.trace, scenario);
  const result = { id: item.id, status: 'fail', checked: [], evidence: [], warnings: [], approvals: [], runs: [], incidents: [] };
  if (engine === 'opencode') result.evidence.push('SubQ credential · ' + (subqKeySet ? 'set' : 'missing'));
  run.cases.push(result);
  let finished = false;
  function finish(error) {
    if (finished) return;
    finished = true;
    result.ms = Date.now() - started;
    let runs = [], errors = [];
    try { ({ runs, errors } = trace.since({ run: 0, error: 0 })); }
    catch (readError) { error ??= readError; }
    result.runs = runs;
    result.incidents = [...new Set([...errors.map(row => row.error_id),
      ...String(error?.message).matchAll(/ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/g).map(match => match[0])])];
    if (error) {
      result.error = error.message.slice(0, 1800);
      result.status = failureStatus(item, engine, [error.message, ...errors.map(e => e.message), ...runs.map(r => r.error_message)].join('\n'));
    } else result.status = result.unverified?.length ? 'unverified' : 'pass';
    if (result.cleanupErrors?.length) {
      result.status = 'fail';
      result.error ??= 'Infrastructure cleanup failed.';
    }
    report(dir, run, result);
    trace.close();
  }
  let check, shell, scratch, failure, teardown;
  // One teardown owns the browser, shell and scratch files. The watchdog also
  // releases the held SubQ slot after it; a normal run releases after all cases.
  async function shutdown({ browser } = {}) {
    if (!teardown) teardown = (async () => {
      const fallback = !check && browser && { close: async () => { await browser.close().catch(() => {}); } };
      return teardownCase({ check: check ?? fallback, shell, async removeScratch() {
        if (!scratch) return;
        const profile = join(scratch, 'profile');
        const hash = createHash('sha256').update(profile).digest('hex').slice(0, 24);
        await rm(join(homedir(), '.jenzi-agent-' + hash), { recursive: true, force: true });
        await unsealDirs({ root: profileGuidance({ profile }) });
        await rm(scratch, { recursive: true, force: true });
      } });
    })();
    return teardown;
  }
  try {
    check = await startCheck({ headless, onWarning(message) {
      result.warnings.push(message);
      console.warn(item.id, message);
    }, onWatchdog: async ({ browser } = {}) => {
      failure ??= new Error('Hard watchdog expired');
      result.cleanupErrors = await shutdown({ browser });
      // The process exits right after this callback. Release only once the
      // browser, shell and native CLI teardown above has settled.
      await admission?.release();
      finish(failure);
    } });
    check.arm(seconds * item.turns.length + 480);
    scratch = await mkdtemp(join(tmpdir(), 'jenzi-eval-'));
    const profile = join(scratch, 'profile');
    // The server-owned admission flag exists only for this disposable profile.
    if (engine === 'opencode') process.env.JENZI_EVAL_OPENCODE_PROFILE = '1';
    else delete process.env.JENZI_EVAL_OPENCODE_PROFILE;
    Object.assign(process.env, { JENZI_PORT: '5820', JENZI_PORT_RANGE: '5820-5829', JENZI_CDP_PORT: 'off',
      JENZI_SHELL_DATA_DIR: profile, JENZI_TRACE_SQLITE: run.trace, JENZI_TRACE_SCENARIO: scenario });
    shell = await startShell({ engineCredentials });
    const { call, request } = shellTools(shell);
    const models = await inventory(call, engine);
    const page = await check.page();
    await bindShellSession(page.context(), shell);
    const allowDownloads = item.checks.includes('ios-bundle') || item.checks.includes('add-item');
    await Promise.race([
      watchApprovals(page, result.approvals, { allowDownloads }),
      exercise({ item, result, engine, models, page, call, request, url: shell.url, trace, profile, scratch, seconds }),
    ]);
  } catch (error) { failure = error; }
  finally {
    result.cleanupErrors = await shutdown();
    finish(failure);
  }
}

export async function run(options) {
  const opencode = options.engine === 'opencode';
  assert.ok((options.engine === 'codex' || opencode) && process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'Only the owner’s Mac can run these evals');
  if (opencode) {
    assert.equal(options.model, opencodeEvalModel, `OpenCode evals require the exact model ${opencodeEvalModel}`);
    assert.equal(options.headless, false, 'OpenCode evals run headed only');
  } else {
    const status = await execFileBuffered(process.env.CODEX_BIN || 'codex', ['login', 'status'], { timeout: 10_000 });
    assert.ok(status.ok && /logged in using ChatGPT/i.test(status.stdout + status.stderr),
      'Sign in to the Codex CLI with ChatGPT on the owner’s Mac. API key logins are unsupported.');
  }
  const admission = opencode ? await acquireEvalAdmission({ env: process.env, owner: 'jenzi-eval:' + process.pid }) : undefined;
  const engineCredentials = opencode && options.subqCredential ? { SUBQ_API_KEY: options.subqCredential } : undefined;
  try {
    if (opencode) {
      // Availability is checked only under the live admission, never in dry-run.
      const version = await execFileBuffered(process.env.OPENCODE_BIN || 'opencode', ['--version'], { timeout: 10_000 });
      assert.ok(version.ok, 'Install the OpenCode CLI on the owner’s Mac before a live OpenCode eval.');
      // The version check is a wait like any other: the grant must still match.
      await admission.revalidate();
    }
    const root = resolve(import.meta.dirname, '../../ADS-memory/.local-artifacts/evals');
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, new Date().toISOString().replaceAll(':', '-') + '-'));
    const run = { scenario: options.scenario, engine: options.engine, trace: join(dir, 'trace.sqlite'), cases: [] };
    console.log('Results:', dir);
    for (const item of options.cases) {
      if (run.cases.length) {
        await waitForCapacity();
        // The grant can change while this run waits behind another holder.
        await admission?.revalidate();
      }
      await runCase(dir, run, item, { ...options, admission, engineCredentials });
    }
    return run.cases.some(c => c.status === 'fail') ? 1 : run.cases.some(c => c.status !== 'pass') ? 2 : 0;
  } finally {
    await admission?.release();
    delete process.env.JENZI_EVAL_OPENCODE_PROFILE;
  }
}
