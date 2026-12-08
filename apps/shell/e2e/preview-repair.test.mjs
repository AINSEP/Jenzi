import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import * as shellCommands from '@jini-ai/platform/shell';
import { expoAppFiles, expoDependencies } from '../server/starter.ts';
import { openExpoWebExport } from './expo-web-export.fixture.mjs';

const expoPath = 'src/App.tsx';
const expoBroken = 'Unable to resolve "./fixture-expo-missing" from "src/App.tsx"';
const expoBad = 'import "./fixture-expo-missing";\nexport default function App() { return null; }\n';
const expoFixed = 'export default function App() { return null; } // Repaired export\n';
const expoGood = 'export default function App() { return null; } // Prior export\n';
const expoRuns = [];
let expoBootFailure = false;
mock.module('@jini-ai/platform/shell', { namedExports: { ...shellCommands, async execFileBuffered(command, args, options) {
  if (!args[0]?.endsWith('/expo/bin/cli') && command !== 'npm') {
    return shellCommands.execFileBuffered(command, args, options);
  }
  assert.equal(command, process.execPath, 'The fixture must never install or run Expo Go');
  assert.deepEqual(args.slice(1), ['export', '--platform', 'web', '--max-workers', '2']);
  const source = await readFile(join(options.cwd, expoPath), 'utf8');
  expoRuns.push(source);
  if (expoBootFailure) return { ok: false, code: 1, stdout: '',
    stderr: "Error: Cannot find module '@expo/cli'\nRequire stack:\n- " + args[0] + '\n\nNode.js v26.12.1' };
  if (source.includes('fixture-expo-missing')) {
    const detail = source.includes('fixture-expo-missing-other') ? expoBroken.replace('missing"', 'missing-other"') : expoBroken;
    return { ok: false, code: 1, stdout: '', stderr: detail + ' token=fixture-secret', error: Object.assign(new Error('Expo exited'), { code: 1 }) };
  }
  await mkdir(join(options.cwd, 'dist'));
  await writeFile(join(options.cwd, 'dist/index.html'), '<h1>' + source.split('// ').at(-1).trim() + '</h1>');
  return { ok: true, stdout: '', stderr: '' };
} } });

const { actionFixture, toolOutput } = await import('./action-fixture.mjs');

const path = 'src/main.jsx';
// The locked Jini launch validates a concrete model ID. The executable is still entirely scripted.
const model = 'claude-sonnet-4-5';
const brokenImport = /Unsupported import: \.\/missing-for-recovery/;
const runtimeError = 'Fixture narrow-window-only error';
const render = label => `import React from 'react'; import { createRoot } from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>${label}</h1>);`;
const invalid = "import './missing-for-recovery';\n" + render('Broken');
const runtime = (message = runtimeError, suffix = '') => `
  const narrow = innerWidth < 750;
  document.getElementById('root').textContent = narrow ? 'Narrow frame' : 'Wide frame';
  if (narrow) throw new Error(${JSON.stringify(message)});
  ${suffix}
`;
const repaired = render('After the repair');
const repairRetry = render('Unexpected second repair write');
const panel = tab => tab.getByRole('tabpanel', { name: 'Preview' });
const action = tab => panel(tab).getByRole('button', { name: 'Fix it', exact: true });
const frame = tab => tab.frameLocator('iframe[title="React app preview"]');
const responseFor = (tab, tool) => tab.waitForResponse(res =>
  res.url().endsWith('/api/tools/call') && res.request().postDataJSON()?.tool === tool, { timeout: 15000 });
const timeout = { timeout: 95000 };

async function setup(t) {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  assert.equal(process.env.JENZI_PORT_RANGE, '5670-5679');
  assert.match(process.env.JENZI_PORT, /^567[0-9]$/);
  const fixture = await actionFixture(t, { scratchRoot, selectFixtureModel: model });
  const { id } = await fixture.call('apps.create', { name: 'Preview repair fixture', platform: 'react' });
  const read = () => fixture.call('workspace.read_source', { id });
  const write = async source => fixture.call('workspace.write_files', { id, revision: (await read()).revision, files: { [path]: source } });
  const route = '/workspace?app=' + id;
  const cwd = () => realpath(join(fixture.profile, id, 'files'));
  const launches = async () => {
    const root = await cwd();
    return (await fixture.log()).filter(row => row.args && row.cwd === root);
  };
  const script = async (source, extra = []) => writeFile(join(fixture.scratch, 'repair-steps.json'), JSON.stringify({ cwd: await cwd(), steps: [
    { toolId: 'workspace.preview_status', input: {}, read: true },
    { toolId: 'workspace.read', input: { path }, read: true },
    { toolId: 'workspace.write_files', input: { files: { [path]: source } } },
    ...extra,
  ] }));
  return { ...fixture, id, read, write, route, launches, script };
}

async function requireOffer(tab, evidence) {
  await action(tab).waitFor({ timeout: 3500 }).catch(error => {
    throw new Error(evidence + ' — Preview has no Fix it action', { cause: error });
  });
}

async function buildFailure(fixture) {
  await fixture.write(render('Before the break'));
  const tab = await fixture.page(fixture.route);
  const before = frame(tab).getByRole('heading', { name: 'Before the break' });
  await before.waitFor();
  await tab.getByRole('tab', { name: 'Code' }).click();
  await tab.getByRole('textbox', { name: 'Editor for ' + path }).fill(invalid);
  await tab.getByRole('button', { name: 'Save', exact: true }).click();
  await tab.getByRole('status').filter({ hasText: 'Saved ' + path }).waitFor();
  const [build] = await Promise.all([responseFor(tab, 'workspace.build'),
    tab.getByRole('button', { name: 'Run build' }).click()]);
  assert.equal(build.ok(), false);
  assert.match(await build.text(), brokenImport);
  await before.waitFor();
  await panel(tab).getByRole('alert').filter({ hasText: brokenImport }).waitFor();
  return tab;
}

async function runtimeFailure(fixture, { width = 850 } = {}) {
  const tab = await fixture.page();
  await tab.setViewportSize({ width, height: 950 });
  const report = responseFor(tab, 'workspace.preview_errors');
  await tab.goto(fixture.url + fixture.route);
  const error = await report;
  assert.equal(error.ok(), true);
  assert.match(error.request().postDataJSON().input.report.message, /Fixture narrow-window-only error/);
  return tab;
}

async function clickRepair(tab, onReply) {
  // Jini cancels its own reader at the terminal frame. Keep a fixture-only stream reader.
  await tab.evaluate(() => {
    const fetchOriginal = window.fetch;
    window.__repairStream = new Promise((resolve, reject) => {
      window.fetch = async (...args) => {
        const response = await fetchOriginal(...args);
        if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
          window.fetch = fetchOriginal;
          response.clone().text().then(resolve, reject);
        }
        return response;
      };
    });
  });
  const [response] = await Promise.all([responseFor(tab, 'agent.reply'), action(tab).click()]);
  if (!response.ok()) assert.fail('Repair admission refused: ' + response.status() + ' ' + await response.text());
  await onReply?.(response.request().postDataJSON().input);
  const body = await tab.evaluate(() => window.__repairStream);
  assert.match(body, /event: end/, body);
  assert.doesNotMatch(body, /event: error/, body);
  return response.request().postDataJSON().input;
}

async function undo(tab, options = {}) {
  await tab.getByRole('tab', { name: 'Diff' }).click();
  const diff = tab.getByRole('tabpanel', { name: 'Diff' });
  if (options.prior) assert.ok((await diff.locator('pre').allTextContents()).includes(options.prior), 'Diff must retain exact prior bytes');
  await diff.getByRole('button', { name: 'Undo', exact: true }).first().click();
}

test('Fix it repairs a saved React build error with one scripted turn', timeout, async t => {
  const f = await setup(t);
  const tab = await buildFailure(f);
  const failed = await f.read();
  assert.equal(failed.files[path], invalid);
  assert.deepEqual(await f.launches(), []);
  await requireOffer(tab, 'Compiler rejected the saved missing import and the last good frame remained');
  if (process.env.JENZI_REPAIR_SCREENSHOTS) {
    for (const mode of ['light', 'dark']) {
      await f.call('appearance.set', { mode });
      await tab.reload();
      await requireOffer(tab, 'Saved failure after switching appearance');
      await tab.waitForFunction(expected => document.documentElement.dataset.colorScheme === expected, mode);
      await panel(tab).getByRole('alert').filter({ hasText: brokenImport })
        .screenshot({ path: join(process.env.JENZI_REPAIR_SCREENSHOTS, 'fix-it-' + mode + '.png') });
    }
  }
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const composer = dock.getByPlaceholder('Message Jenzi…');
  await composer.fill('Keep this unsent draft');
  await f.script(repaired);
  // A concurrent Preview refresh can re-acknowledge the same saved failure just before admission.
  await tab.route('**/api/tools/call', async route => {
    const request = route.request().postDataJSON();
    if (request?.tool !== 'agent.reply') return route.fallback();
    const input = { id: f.id, viewId: request.input.previewRepair.viewId };
    const refreshed = await f.call('workspace.preview', input);
    await f.call('workspace.preview_shown', { ...input, leaseVersion: refreshed.leaseVersion, visible: true });
    await route.continue();
  });
  const input = await clickRepair(tab);
  assert.ok(input.threadId, 'Repair needs a current app thread');
  assert.equal(input.id, f.id);
  assert.equal(input.selection.model, model);
  assert.equal(input.preferSubagents, false);
  assert.doesNotMatch(input.message ?? '', brokenImport);
  assert.equal(await composer.inputValue(), 'Keep this unsent draft');
  const [launch] = await f.launches();
  assert.equal((await f.launches()).length, 1);
  assert.equal(launch.resume, null);
  assert.ok(launch.args.includes(model));
  assert.ok(launch.args.includes('--disallowedTools') && launch.args.includes('Task') && launch.args.includes('Write'));
  assert.ok(launch.args.includes('--strict-mcp-config') && launch.args.includes('mcp__jini__*'));
  assert.doesNotMatch(launch.prompt, brokenImport, 'Diagnostics belong in tool data, not the engine prompt');
  const rows = (await f.log()).filter(row => row.toolId);
  assert.deepEqual(rows.map(row => row.toolId), ['workspace.preview_status', 'workspace.read', 'workspace.write_files']);
  const status = toolOutput(rows[0].result, rows[0].toolId);
  assert.equal(status.lastBuild.ok, false);
  assert.equal(status.lastBuild.revision, failed.revision.revisionId);
  assert.equal(status.repairDiagnostic.phase, 'build');
  assert.match(status.repairDiagnostic.message, brokenImport);
  assert.equal(toolOutput(rows[1].result, rows[1].toolId).content, invalid);
  assert.equal(toolOutput(rows[2].result, rows[2].toolId).built, true);
  await frame(tab).getByRole('heading', { name: 'After the repair' }).waitFor();
  await panel(tab).getByRole('alert').filter({ hasText: brokenImport }).waitFor({ state: 'hidden' });
  assert.equal((await f.read()).files[path], repaired);
});

test('Fix it repairs only the current window’s React runtime error and Undo restores its checkpoint', timeout, async t => {
  const f = await setup(t);
  const source = runtime();
  await f.write(source);
  const wide = await f.page(f.route);
  await frame(wide).getByText('Wide frame', { exact: true }).waitFor();
  const narrow = await runtimeFailure(f, { width: 650 });
  assert.equal(await action(wide).count(), 0);
  await requireOffer(narrow, 'Only the narrow window reported its visible runtime error');
  await f.script(repaired);
  await clickRepair(narrow);
  await frame(narrow).getByRole('heading', { name: 'After the repair' }).waitFor();
  const status = (await f.log()).find(row => row.toolId === 'workspace.preview_status');
  assert.match(JSON.stringify(toolOutput(status.result, status.toolId).runtimeErrors), /Fixture narrow-window-only error/);
  assert.equal((await f.launches()).length, 1);
  assert.equal(await action(wide).count(), 0);
  await undo(narrow);
  await narrow.getByRole('status').filter({ hasText: 'Turn undone.' }).waitFor();
  assert.equal((await f.read()).files[path], source);

  await f.write(runtime(runtimeError, '// independently edited'));
  await narrow.getByRole('tab', { name: 'Preview', exact: true }).click();
  await requireOffer(narrow, 'Independent runtime revision');
  await clickRepair(narrow);
  const ownerEdit = render('Concurrent owner edit');
  await f.write(ownerEdit);
  await undo(narrow);
  await narrow.getByRole('alert').filter({ hasText: /changed outside that AI turn/ }).waitFor();
  assert.equal((await f.read()).files[path], ownerEdit);
});

test('Fix it consumes repeated clicks and stops after the same or a new repair error', timeout, async t => {
  const f = await setup(t);
  await f.write(runtime());
  const tab = await runtimeFailure(f, { width: 650 });
  await requireOffer(tab, 'The reporting window has a live runtime failure');
  const agentHandle = await action(tab).getAttribute('data-agent-element');
  let changed = false;
  const endpoint = '**/api/tools/call';
  const stale = async route => {
    if (changed || route.request().postDataJSON()?.tool !== 'agent.reply') return route.fallback();
    changed = true;
    await f.write(runtime(runtimeError, '// independent source change before admission'));
    await route.continue();
  };
  await tab.route(endpoint, stale);
  const [staleReply] = await Promise.all([responseFor(tab, 'agent.reply'), action(tab).click()]);
  assert.equal(staleReply.ok(), false, 'Stale offer must fail before a stream starts');
  await tab.unroute(endpoint, stale);
  assert.deepEqual(await f.launches(), []);

  for (const [index, nextError] of [runtimeError, runtimeError + ' (changed)'].entries()) {
    await tab.reload();
    await requireOffer(tab, 'Fresh independent failure must rearm');
    // A successful compile still has a startup error on this new repair-created revision.
    const candidate = runtime(nextError, '// repair candidate ' + index);
    await f.script(candidate, [{ toolId: 'workspace.write_files', input: { files: { [path]: repairRetry } } }]);
    const reported = responseFor(tab, 'workspace.preview_errors');
    const first = clickRepair(tab);
    const response = await responseFor(tab, 'agent.reply');
    // Replay the actual button request while the admitted engine is still working.
    const replay = await f.request('agent.reply', response.request().postDataJSON().input, 'text/event-stream');
    assert.equal(replay.ok, false, 'An active repair must not admit a repeated click');
    await first;
    assert.equal((await f.read()).files[path], candidate, 'A repair turn cannot silently write a second batch');
    await reported;
    const again = await f.request('agent.reply', response.request().postDataJSON().input, 'text/event-stream');
    assert.equal(again.ok, false, 'A finished repair must not admit the spent offer');
    assert.equal((await f.launches()).length, index + 1);
    await tab.reload();
    await frame(tab).getByText('Narrow frame', { exact: true }).waitFor();
    await tab.getByRole('button', { name: 'Refresh preview' }).click();
    await tab.getByRole('tab', { name: 'Code' }).click();
    await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
    await frame(tab).getByText('Narrow frame', { exact: true }).waitFor();
    await panel(tab).getByRole('alert').filter({ hasText: nextError }).waitFor();
    await action(tab).waitFor({ state: 'hidden' });
    assert.equal((await f.launches()).length, index + 1, 'Refresh or navigation retried the repair');
    if (index === 0) await f.write(runtime(runtimeError, '// independent edit'));
    else {
      const spent = (await f.read()).revision;
      await f.write(render('Independent source change'));
      const restored = await f.write(candidate);
      assert.equal(restored.revision.revisionId, spent.revisionId, 'Returning to the same bytes keeps the Jini content ID');
      assert.ok(restored.revision.generation > spent.generation, 'Independent edits still create a new source generation');
    }
  }
  const defects = agentHandle === null ? [] : ['Fix it exposed a delegated agent handle'];
  await requireOffer(tab, 'A new source generation must rearm even when independent edits return to the same bytes')
    .catch(error => defects.push(error.message));
  assert.deepEqual(defects, [], 'Fix it is an owner action and must rearm for an independent source generation');
  assert.equal((await f.launches()).length, 2, 'A new offer is not itself a launch');
});

test('Undo of a repair never overwrites the last working build with an invalid draft', timeout, async t => {
  const f = await setup(t);
  const tab = await buildFailure(f);
  await requireOffer(tab, 'The saved invalid draft has no path to a repair checkpoint');
  await f.script(repaired);
  await clickRepair(tab);
  await frame(tab).getByRole('heading', { name: 'After the repair' }).waitFor();
  const before = await f.read();
  await tab.getByRole('tab', { name: 'Diff' }).click();
  await tab.getByRole('tabpanel', { name: 'Diff' }).getByRole('button', { name: 'Undo', exact: true }).waitFor();
  const refused = responseFor(tab, 'workspace.undo_turn');
  await undo(tab, { prior: invalid });
  const result = await refused;
  assert.equal(result.ok(), false, 'Undo of an invalid draft must be rejected');
  assert.match(await result.text(), brokenImport);
  assert.deepEqual(await f.read(), before);
  await tab.reload();
  await tab.getByRole('tab', { name: 'Diff', exact: true }).click();
  await tab.getByRole('tabpanel', { name: 'Diff' }).getByRole('button', { name: 'Undo', exact: true }).waitFor();
  assert.ok((await tab.getByRole('tabpanel', { name: 'Diff' }).locator('pre').allTextContents()).includes(invalid),
    'The invalid prior bytes disappeared from Diff after reopening the workspace');
  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  await frame(tab).getByRole('heading', { name: 'After the repair' }).waitFor();
  assert.equal((await f.launches()).length, 1);
});

async function setupExpo(t, { installed = true, firstBuild = false } = {}) {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  assert.equal(process.env.JENZI_PORT_RANGE, '5750-5759');
  const fixture = await actionFixture(t, { scratchRoot, previewListeners: true, selectFixtureModel: model });
  const { id } = await fixture.call('apps.create', { name: 'Expo repair fixture', platform: 'expo' });
  const sdk = join(fixture.profile, 'expo', 'sdk-' + expoDependencies.expo);
  const install = async () => {
    const bin = join(sdk, 'node_modules', 'expo', 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, 'cli'), 'throw new Error("Unexpected real Expo invocation");');
    await writeFile(join(sdk, '.installed'), '');
  };
  if (installed) await install();
  const read = () => fixture.call('workspace.read_source', { id });
  const save = async content => fixture.call('workspace.save_file', { id, path: expoPath, content, revision: (await read()).revision });
  const build = () => fixture.request('workspace.build', { id });
  const preview = () => fixture.call('workspace.preview', { id });
  const route = '/workspace?app=' + id;
  const root = join(fixture.profile, id, 'files');
  const write = async (source = expoGood) => fixture.call('workspace.write_files', {
    id, revision: (await read()).revision, files: { [expoPath]: source, 'src/hooks.ts': 'export {};\n' },
  });
  const seed = async () => {
    if (!firstBuild && installed) return write();
    // A first build can encounter existing owner files without any export checkpoint.
    await mkdir(join(root, 'src'), { recursive: true });
    for (const [path, source] of Object.entries({ ...expoAppFiles, [expoPath]: expoGood, 'src/hooks.ts': 'export {};\n' })) {
      await writeFile(join(root, path), source);
    }
  };
  await seed();
  const cwd = await realpath(root);
  const launches = async () => (await fixture.log()).filter(row => row.args && row.cwd === cwd);
  const rows = async () => (await fixture.log()).filter(row => row.toolId);
  const script = async (content, { retry, waitForFixture } = {}) =>
    writeFile(join(fixture.scratch, 'repair-steps.json'), JSON.stringify({ cwd, steps: [
      { toolId: 'workspace.preview_status', input: {}, read: true },
      { toolId: 'workspace.read', input: { path: expoPath }, read: true },
      { toolId: 'workspace.write_files', input: { files: { [expoPath]: content } }, waitForFixture },
      ...(retry ? [{ toolId: 'workspace.write_files', input: { files: { [expoPath]: retry } } }] : []),
    ] }));
  const phoneRequests = [];
  const open = async () => {
    const tab = await fixture.page();
    tab.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/api/tools/call') &&
          ['workspace.phone_preview', 'workspace.phone_qr', 'workspace.expo_answer'].includes(request.postDataJSON()?.tool)) phoneRequests.push(request.url());
    });
    await tab.goto(fixture.url + route);
    return tab;
  };
  return { ...fixture, id, install, read, save, write, build, preview, open, launches, rows, script, phoneRequests };
}

async function failExpo(f, content = expoBad) {
  const saved = await f.save(content);
  assert.equal((await f.read()).files[expoPath], content);
  const failed = await f.build();
  assert.equal(failed.ok, false, 'A saved Expo web export must fail before checking for an offer');
  const { error } = await failed.json();
  assert.ok(error?.includes(expoBroken), error);
  assert.ok(expoRuns.includes(content), 'The exporter did not read the saved source');
  return saved;
}

async function exportHeading(f, artifact, heading) {
  const tab = await f.page('/expo-export-test-host', { waitUntil: 'domcontentloaded' });
  try {
    const exported = await openExpoWebExport(tab, f.url, artifact?.expoUrl);
    await exported.getByRole('heading', { name: heading, exact: true }).waitFor();
  } finally { await tab.context().close(); }
}

function assertBuildOnly(status) {
  assert.equal(status.observed, false);
  assert.equal(status.shownRevision, null);
  assert.deepEqual(status.runtimeErrors, []);
}

test('Fix it repairs a saved Expo web export error once', timeout, async t => {
  for (const firstBuild of [false, true]) await t.test(firstBuild ? 'First export, no frame' : 'With a last-good export', async sub => {
    const f = await setupExpo(sub, { firstBuild });
    const failed = await failExpo(f);
    const preview = await f.preview();
    if (firstBuild) assert.equal(preview.artifact, null);
    else await exportHeading(f, preview.artifact, 'Prior export');
    const tab = await f.open();
    assert.deepEqual(await f.launches(), []);
    await requireOffer(tab, 'Saved Expo export rejected the source before any agent launch');
    assert.equal(await panel(tab).locator('iframe').count(), 0, 'Standalone Expo must not embed its web export');
    await f.script(expoFixed);
    const input = await clickRepair(tab);
    assert.equal(input.id, f.id);
    assert.ok(input.threadId);
    assert.equal(input.preferSubagents, false);
    const [launch] = await f.launches();
    assert.equal((await f.launches()).length, 1);
    assert.equal(launch.resume, null);
    assert.ok(launch.args.includes(model));
    assert.ok(launch.args.includes('--disallowedTools') && launch.args.includes('Task') && launch.args.includes('Write'));
    assert.ok(launch.args.includes('--strict-mcp-config') && launch.args.includes('mcp__jini__*'));
    assert.ok(!launch.prompt.includes(expoBroken));
    const rows = await f.rows();
    assert.deepEqual(rows.map(row => row.toolId), ['workspace.preview_status', 'workspace.read', 'workspace.write_files']);
    const status = toolOutput(rows[0].result, rows[0].toolId);
    assertBuildOnly(status);
    assert.equal(status.lastBuild.revision, failed.revision.revisionId);
    assert.equal(status.repairDiagnostic.phase, 'build');
    assert.ok(status.repairDiagnostic.message.includes(expoBroken));
    assert.doesNotMatch(status.repairDiagnostic.message, /fixture-secret|\/build-[^/]+\//);
    assert.equal(toolOutput(rows[1].result, rows[1].toolId).content, expoBad);
    assert.equal(toolOutput(rows[2].result, rows[2].toolId).built, true);
    const repairedSource = await f.read();
    assert.equal(repairedSource.files[expoPath], expoFixed);
    const current = (await f.preview()).artifact;
    assert.equal(current.revision, repairedSource.revision.revisionId);
    await exportHeading(f, current, 'Repaired export');
    await panel(tab).getByText(/Unable to resolve|has not been verified|Repair in progress/).waitFor({ state: 'hidden' });
    await action(tab).waitFor({ state: 'hidden' });
    assertBuildOnly(toolOutput((await f.turn([{ toolId: 'workspace.preview_status', input: {}, read: true }], f.id)).results[0],
      'workspace.preview_status'));
    assert.deepEqual(f.phoneRequests, []);
    await tab.context().close();
  });
});

test('Expo Fix it rejects stale, foreign and spent offers', timeout, async t => {
  const f = await setupExpo(t);
  const initial = await failExpo(f);
  const tab = await f.open();
  await requireOffer(tab, 'Confirmed saved Expo export error with last-good still present');
  const routePattern = '**/api/tools/call';
  const replyRequest = input => f.request('agent.reply', input, 'text/event-stream');
  async function intercept(check) {
    const handle = async route => {
      const body = route.request().postDataJSON();
      if (body?.tool !== 'agent.reply') return route.fallback();
      try { await check(body.input); await route.continue(); }
      catch (error) { await route.abort(); throw error; }
    };
    await tab.route(routePattern, handle);
    try {
      const [refused] = await Promise.all([responseFor(tab, 'agent.reply'), action(tab).click()]);
      assert.equal(refused.ok(), false);
      return refused.request().postDataJSON().input;
    } finally { await tab.unroute(routePattern, handle); }
  }
  const stale = await intercept(async input => {
    const foreign = await replyRequest({ ...input, windowId: randomUUID() });
    assert.equal(foreign.ok, false, 'Another window must not spend this view’s offer');
    const { viewId } = input.previewRepair;
    const refreshed = await f.call('workspace.preview', { id: f.id, viewId });
    await f.call('workspace.preview_shown', { id: f.id, viewId, leaseVersion: refreshed.leaseVersion, visible: false });
    const hidden = await replyRequest(input);
    assert.equal(hidden.ok, false, 'A hidden pane must not spend its offer');
    await f.call('workspace.preview_shown', { id: f.id, viewId, leaseVersion: refreshed.leaseVersion, visible: true });
    await f.save(expoGood);
    const current = await f.save(expoBad);
    assert.equal(current.revision.revisionId, initial.revision.revisionId);
    assert.ok(current.revision.generation > initial.revision.generation);
  });
  assert.equal((await replyRequest(stale)).ok, false);
  assert.deepEqual(await f.launches(), []);

  // Save after admission but before the scripted source tool reaches the existing write gate.
  await tab.reload();
  await requireOffer(tab, 'The new generation must get its own offer');
  await f.script(expoFixed, { waitForFixture: 'allow-expo-write' });
  await clickRepair(tab, async input => {
    try {
      assert.equal((await replyRequest(input)).ok, false, 'Active offer cannot launch again');
      const deadline = Date.now() + 12_000;
      while (!(await f.rows()).some(row => row.toolId === 'workspace.read')) {
        assert.ok(Date.now() < deadline, 'The repair must read source before the owner edit');
        await delay(25);
      }
      await f.save(expoBad + '// Edit after admission\n');
    } finally { await writeFile(join(f.scratch, 'allow-expo-write'), ''); }
  });
  assert.match(JSON.stringify((await f.rows()).at(-1).result), /source changed|project changed/i);
  assert.equal((await f.read()).files[expoPath], expoBad + '// Edit after admission\n');

  for (const [index, candidate] of [expoBad, expoBad.replace('missing"', 'missing-other"')].entries()) {
    await failExpo(f, expoBad + '// Independent change ' + index + '\n');
    await tab.reload();
    await requireOffer(tab, 'Independent owner edit rearmed Expo repair');
    await f.script(candidate, { retry: expoFixed });
    const before = await f.read();
    const input = await clickRepair(tab);
    assert.deepEqual(await f.read(), before);
    const rows = (await f.rows()).slice(-2);
    assert.equal(rows[0].result.isError, true, 'The failed export must reject the first source batch');
    assert.equal(expoRuns.at(-1), candidate);
    assert.match(JSON.stringify(rows[1].result), /one source batch/);
    assert.equal((await replyRequest(input)).ok, false, 'A spent offer must stay spent');
    await tab.reload();
    await panel(tab).getByText('Preview repair stopped').waitFor();
    await tab.getByRole('tab', { name: 'Code', exact: true }).click();
    await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
    await panel(tab).getByText('Preview repair stopped').waitFor();
    assert.equal(await action(tab).count(), 0);
    assert.equal((await f.launches()).length, index + 2, 'Reloading or navigating retried the repair');
  }
});

test('Expo repair Undo refuses the unbuildable prior draft', timeout, async t => {
  const f = await setupExpo(t);
  await failExpo(f);
  const tab = await f.open();
  await requireOffer(tab, 'Confirmed unbuildable saved Expo draft before checking its repair checkpoint');
  await f.script(expoFixed);
  await clickRepair(tab);
  const before = await f.read();
  const artifact = (await f.preview()).artifact;
  await tab.getByRole('tab', { name: 'Diff', exact: true }).click();
  const diff = tab.getByRole('tabpanel', { name: 'Diff' });
  await diff.getByRole('button', { name: 'Undo', exact: true }).waitFor();
  const builds = expoRuns.length;
  const refused = responseFor(tab, 'workspace.undo_turn');
  await undo(tab, { prior: expoBad });
  const result = await refused;
  assert.equal(result.ok(), false);
  assert.ok((await result.json()).error?.includes(expoBroken));
  assert.deepEqual(expoRuns.slice(builds), [expoBad], 'Undo must re-export the prior bytes before discarding them');
  assert.deepEqual(await f.read(), before);
  await exportHeading(f, artifact, 'Repaired export');

  await tab.reload();
  await tab.getByRole('tab', { name: 'Diff', exact: true }).click();
  await diff.getByRole('button', { name: 'Undo', exact: true }).waitFor();
  assert.ok((await diff.locator('pre').allTextContents()).includes(expoBad), 'Reopened Diff must show exact invalid prior bytes');
  await f.write(expoGood);
  const owner = await f.read();
  const ownerArtifact = (await f.preview()).artifact;
  const buildsBeforeConflict = expoRuns.length;
  await undo(tab);
  await tab.getByRole('alert').filter({ hasText: /changed outside that AI turn/ }).waitFor();
  assert.equal(expoRuns.length, buildsBeforeConflict, 'A source conflict must refuse Undo before exporting');
  assert.deepEqual(await f.read(), owner);
  await exportHeading(f, ownerArtifact, 'Prior export');
});

test('Expo build repair only offers for saved web-export failures', timeout, async t => {
  const f = await setupExpo(t, { installed: false, firstBuild: true });
  const tab = await f.open();
  await tab.getByRole('tab', { name: 'Preview', exact: true }).waitFor();
  const setup = await f.preview();
  assert.equal(setup.needsExpoSdk, true);
  assert.equal(await action(tab).count(), 0);
  await f.install();
  await f.write();
  const before = await f.read();
  const rejected = await f.turn([{ toolId: 'workspace.write_files', input: { files: { [expoPath]: expoBad } } },
    { toolId: 'workspace.preview_status', input: {}, read: true }], f.id);
  assert.equal(rejected.results[0].isError, true, 'Agent candidate must fail its build gate');
  const status = toolOutput(rejected.results[1], 'workspace.preview_status');
  assert.equal(status.lastBuild.revision, null);
  assert.ok(status.lastBuild.error.includes(expoBroken));
  assertBuildOnly(status);
  assert.deepEqual(await f.read(), before);
  assert.equal(await action(tab).count(), 0);
  await failExpo(f);
  await requireOffer(tab, 'Positive control is a confirmed, saved web-export failure');
  expoBootFailure = true;
  try {
    const buildAfterBootFailure = async () => {
      const failure = await f.build();
      assert.equal(failure.ok, false);
      assert.match((await failure.json()).error, /Cannot find module '@expo\/cli'/);
      const state = responseFor(tab, 'workspace.preview_repair_state');
      await tab.reload();
      return (await state).json();
    };
    const retained = await buildAfterBootFailure();
    assert.ok(retained.offer && retained.diagnostic.includes(expoBroken),
      'An Expo launcher failure must not replace the saved source diagnostic');
    await f.save(expoBad + '// A separate source generation\n');
    assert.deepEqual(await buildAfterBootFailure(), {}, 'An Expo launcher failure must not create a repair offer');
  } finally { expoBootFailure = false; }
  assert.deepEqual(f.phoneRequests, []);
  assert.equal((await f.launches()).length, 1, 'Only the explicit rejected write probe may launch');
});
