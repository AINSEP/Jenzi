import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import { launchBrowserServer } from '../../apps/shell/e2e/chromium.mjs';
import { shellTools } from '../../apps/shell/e2e/shell-tools.mjs';
import { startShell } from '../../apps/shell/server/start.mjs';
import { evalProfilePrefix } from '../../features/chat/src/contract.ts';
import { restrictAgentAccess } from './agent-access.mjs';
import { bounded, watchApprovals } from './chat-check.mjs';
import { report, suiteSummary } from './report.mjs';
import { exercise } from './run-suite.mjs';
import { runSession } from './session-suite.mjs';
import { openTrace } from './trace.mjs';

async function openProfile(run) {
  const scratch = await mkdtemp(join(tmpdir(), evalProfilePrefix));
  const profile = join(scratch, 'profile');
  Object.assign(process.env, { JENZI_PORT: '5820', JENZI_PORT_RANGE: '5820-5829', JENZI_CDP_PORT: 'off',
    JENZI_SHELL_DATA_DIR: profile, JENZI_TRACE_SQLITE: run.trace, JENZI_TRACE_SCENARIO: run.scenario });
  const shell = await startShell({ scopedWorkspace: true, evalSession: true });
  const { call, request } = shellTools(shell);
  let reset;
  return { shell, profile, scratch, call, request, url: shell.url, close: shell.close,
    reset() {
      reset ??= shell.resetEvalSession().finally(() => { reset = undefined; });
      return bounded(() => reset, 30_000, 'Reset eval session');
    },
    state: shell.evalSessionState };
}

async function openBrowser(headless) {
  const { browser, server } = await launchBrowserServer({ headless });
  return { browser, close: () => server.close() };
}

function verifyTools(item, runs) {
  const tools = new Set(runs.flatMap(run => run.tools).filter(tool => !tool.is_error).map(tool => tool.name));
  for (const group of item.tools) {
    assert.ok(group.some(name => tools.has(name)), 'Missing successful tool call: ' + group.join(' or '));
  }
}

async function verifyOutcome(item, { call, page }) {
  if (item.appName) assert.equal((await call('apps.list', {}))[0]?.name, item.appName);
  if (item.heading) {
    await page.frameLocator('iframe[title="React app preview"]')
      .getByRole('heading', { name: item.heading, exact: true }).waitFor();
  }
}

async function runCase({ profile, browser, item, result, run, seconds, engine }) {
  const page = await browser.browser.newPage({ viewport: { width: 1440, height: 950 }, reducedMotion: 'reduce' });
  const trace = openTrace(run.trace, run.scenario);
  let mark;
  try {
    mark = trace.mark();
    await bindShellSession(page.context(), profile.shell);
    const agents = await profile.call('agent.inventory', {});
    await restrictAgentAccess({ call: profile.call, agents, engine });
    await bounded(() => Promise.race([
      watchApprovals(page, result.approvals),
      exercise({ ...profile, page, item, result, engine, agents, seconds, trace }),
    ]), (item.turns.length * seconds + 480) * 1000, 'Eval case');
    verifyTools(item, trace.since(mark).runs);
    await verifyOutcome(item, { call: profile.call, page });
  } finally {
    try {
      await bounded(() => page.context().close(), 20_000, 'Case browser context shutdown');
      if (mark) {
        const { runs, errors } = trace.since(mark);
        result.runs = runs;
        result.incidents = errors.map(error => error.error_id);
      }
    } finally { trace.close(); }
  }
}

export async function runSharedSuite({ scenario, plan, engine, headless }) {
  const root = resolve(import.meta.dirname, '../../ADS-memory/.local-artifacts/evals');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, new Date().toISOString().replaceAll(':', '-') + '-'));
  const run = { scenario, engine, trace: join(dir, 'trace.sqlite'), cases: [] };
  console.log('Results:', dir);
  await runSession(plan.cases, {
    openProfile: () => openProfile(run),
    openBrowser: () => openBrowser(headless),
    runCase: input => runCase({ ...input, run, engine, seconds: plan.seconds }),
    onResult(result) {
      run.cases.push(result);
      report(dir, run, result);
      suiteSummary(dir, run);
    },
  });
  return run.cases.some(item => item.status === 'fail') ? 1 : run.cases.some(item => item.status !== 'pass') ? 2 : 0;
}
