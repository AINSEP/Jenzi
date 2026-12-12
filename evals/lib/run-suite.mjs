import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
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
import { checkpoint } from './journey.mjs';
import { checkCase, phoneCheckpoint, prepare } from './checks.mjs';
import { failureStatus, report } from './report.mjs';
import { openTrace } from './trace.mjs';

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
  return models;
}

export async function exercise(context) {
  const { item, page, engine, models, seconds, trace } = context;
  const before = await prepare(context, item.seed);
  const turns = [];
  const snapshots = [];
  const guidance = item.checks.includes('pinned-guidance');
  const prompts = guidance ? await guidanceTurns(item.turns, context.scratch) : item.turns;
  for (const turn of prompts) {
    const preferred = models.find(option => option.id === 'gpt-6.2-sol') ?? models[0];
    const option = turn.model === 'second' ? models[1] : turn.model === 'first' ? models[0] : preferred;
    assert.ok(option, 'The picker did not offer a second concrete model');
    const selection = { engine, model: option.id, models, reasoning: item.reasoning };
    const delay = item.checks.includes('repair-picker-committed');
    if (!delay && (!turns.length || turn.model || snapshots.length)) await pick(page, selection);
    const send = () => sendTurn({ page, turn, selection, seconds, trace });
    turns.push(delay ? await pendingPickerRepair(page, selection, send)
      : guidance ? await observeGuidance(send) : await send());
    if (item.checks.includes('created-filled-landed')) {
      const current = await checkpoint(context, turns.at(-1), snapshots.at(-1));
      snapshots.push(current);
      if (snapshots.length === 1) {
        if (current.platform === 'expo') {
          await page.getByRole('button', { name: 'Start phone preview', exact: true }).waitFor();
        }
        await page.reload();
        await page.getByRole('tabpanel', { name: 'Preview' }).waitFor();
        const history = await context.call('workspace.turns', { id: current.id });
        assert.equal(history[0]?.turnId, current.turnId);
      }
      // Keep the first checked session alive across the app-chat edit.
      if (item.checks.includes('phone-start-and-revision')) {
        current.checkedPhone = await phoneCheckpoint(context, current, snapshots.length === 1);
      }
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

async function runCase(dir, run, item, { headless, seconds, engine }) {
  const started = Date.now();
  const scenario = run.scenario + '/' + item.id;
  const trace = openTrace(run.trace, scenario);
  const result = { id: item.id, status: 'fail', checked: [], evidence: [], warnings: [], approvals: [], runs: [], incidents: [] };
  run.cases.push(result);
  function finish(error) {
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
  let check, shell, scratch, failure;
  try {
    check = await startCheck({ headless, onWarning(message) {
      result.warnings.push(message);
      console.warn(item.id, message);
    }, onWatchdog: () => finish(new Error('Hard watchdog expired')) });
    check.arm(seconds * item.turns.length + 480);
    scratch = await mkdtemp(join(tmpdir(), 'jenzi-eval-'));
    const profile = join(scratch, 'profile');
    Object.assign(process.env, { JENZI_PORT: '5820', JENZI_PORT_RANGE: '5820-5829', JENZI_CDP_PORT: 'off',
      JENZI_SHELL_DATA_DIR: profile, JENZI_TRACE_SQLITE: run.trace, JENZI_TRACE_SCENARIO: scenario });
    shell = await startShell();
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
    result.cleanupErrors = await teardownCase({ check, shell, async removeScratch() {
      if (!scratch) return;
      const profile = join(scratch, 'profile');
      const hash = createHash('sha256').update(profile).digest('hex').slice(0, 24);
      await rm(join(homedir(), '.jenzi-agent-' + hash), { recursive: true, force: true });
      await unsealDirs({ root: profileGuidance({ profile }) });
      await rm(scratch, { recursive: true, force: true });
    } });
    finish(failure);
  }
}

export async function run(options) {
  assert.ok(options.engine === 'codex' && process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'Only the owner’s Mac can run Codex evals');
  const status = await execFileBuffered(process.env.CODEX_BIN || 'codex', ['login', 'status'], { timeout: 10_000 });
  assert.ok(status.ok && /logged in using ChatGPT/i.test(status.stdout + status.stderr),
    'Sign in to the Codex CLI with ChatGPT on the owner’s Mac. API key logins are unsupported.');
  const root = resolve(import.meta.dirname, '../../ADS-memory/.local-artifacts/evals');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, new Date().toISOString().replaceAll(':', '-') + '-'));
  const run = { scenario: options.scenario, engine: options.engine, trace: join(dir, 'trace.sqlite'), cases: [] };
  console.log('Results:', dir);
  for (const item of options.cases) {
    if (run.cases.length) await waitForCapacity();
    await runCase(dir, run, item, options);
  }
  return run.cases.some(c => c.status === 'fail') ? 1 : run.cases.some(c => c.status !== 'pass') ? 2 : 0;
}
