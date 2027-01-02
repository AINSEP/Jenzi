import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { useFixturePorts } from './sandbox-shell.mjs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import * as shellCommands from '@jini-ai/platform/shell';
import { expoAppFiles, expoDependencies, expoFacesFiles } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { clickRepair, repairAction as action, scriptReactRepair } from './fixtures/preview-repair.mjs';
import { pressWhenEnabled } from './fixtures/press-when-enabled.mjs';

const expoPath = 'mobile/src/App.tsx';
const expoGood = 'export default function App() { return null; }\n';
// Spec web-mobile-both slice 1: Jenzi never exports an Expo app for the web. Any Expo CLI or npm
// launch from a build is recorded here and fails, so the test sees it.
const expoRuns = [];
mock.module('@jini-ai/platform/shell', { namedExports: { ...shellCommands, async execFileBuffered(command, args, options) {
  if (!args[0]?.endsWith('/expo/bin/cli') && command !== 'npm') {
    return shellCommands.execFileBuffered(command, args, options);
  }
  expoRuns.push([command, ...args.slice(1)].join(' '));
  return { ok: false, code: 1, stdout: '', stderr: 'The fixture never runs Expo or npm.' };
} } });

const { actionFixture, toolOutput } = await import('./action-fixture.mjs');

const path = 'web/src/main.jsx';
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
const earlierSave = render('First of two repair saves');
const panel = tab => tab.getByRole('tabpanel', { name: 'Preview' });
const frame = tab => tab.frameLocator('iframe[title="React app preview"]');
const responseFor = (tab, tool) => tab.waitForResponse(res =>
  res.url().endsWith('/api/tools/call') && res.request().postDataJSON()?.tool === tool, { timeout: 15000 });
const timeout = { timeout: 95000 };

async function setup(t) {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5670-5679');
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
  const script = (source, extra) => scriptReactRepair(fixture, id, path, source, extra);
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
    pressWhenEnabled(tab.getByRole('button', { name: 'Run build' }))]);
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
  const composer = dock.locator('textarea.jini-composer-input');
  await composer.fill('Keep this unsent draft');
  await f.script(repaired);
  // A concurrent Preview refresh can re-acknowledge the same saved failure just before admission.
  await tab.route('**/api/tools/call', async route => {
    const request = route.request().postDataJSON();
    if (request?.tool !== 'agent.reply.start') return route.fallback();
    const input = { id: f.id, viewId: request.input.previewRepair.viewId };
    const refreshed = await f.call('workspace.preview', input);
    await f.call('workspace.preview_shown', { ...input, leaseVersion: refreshed.leaseVersion, visible: true });
    await route.fallback();
  });
  const input = await clickRepair(tab);
  assert.ok(input.threadId, 'Repair needs a current app thread');
  assert.equal(input.id, f.id);
  assert.equal(input.selection.model, model);
  assert.equal(Object.hasOwn(input, 'preferSubagents'), false);
  assert.doesNotMatch(input.message ?? '', brokenImport);
  assert.equal(await composer.inputValue(), 'Keep this unsent draft');
  const [launch] = await f.launches();
  assert.equal((await f.launches()).length, 1);
  assert.equal(launch.resume, null);
  assert.ok(launch.args.includes(model));
  assert.ok(launch.args.includes('bypassPermissions'), 'A repair turn runs with the same permissions as any chat');
  const deniedAt = launch.args.indexOf('--disallowedTools');
  const deniedEnd = launch.args.findIndex((value, index) => index > deniedAt && value.startsWith('--'));
  const denied = deniedAt < 0 ? [] : launch.args.slice(deniedAt + 1, deniedEnd < 0 ? undefined : deniedEnd);
  for (const name of ['Read', 'Write', 'Bash']) assert.ok(!denied.includes(name), name + ' is denied to a repair turn');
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

test('Fix it pressed while the chat is still being found sends once, to that chat', timeout, async t => {
  const f = await setup(t);
  const { id: threadId } = await f.call('chat.create', { appId: f.id });
  await f.call('chat.save', { appId: f.id, id: threadId, message: { id: randomUUID(), role: 'user', content: 'Earlier request' } });
  const tab = await buildFailure(f);
  await requireOffer(tab, 'Saved build failure');
  assert.equal(await tab.getByRole('complementary', { name: 'Assistant' }).isVisible(), false, 'The click must open the chat');
  await f.script(repaired);
  let release, asked;
  const held = new Promise(resolve => { release = resolve; });
  const lookup = new Promise(resolve => { asked = resolve; });
  let replies = 0;
  await tab.route('**/api/tools/call', async route => {
    const { tool } = route.request().postDataJSON() ?? {};
    if (tool === 'agent.reply.start') replies += 1;
    if (tool === 'chat.list') { asked(); await held; }
    await route.fallback();
  });
  const sent = clickRepair(tab);
  await lookup;
  // Long enough for a repair that does not wait to be refused or sent to an empty chat.
  await tab.waitForTimeout(1000);
  assert.equal(replies, 0);
  release();
  assert.equal((await sent).threadId, threadId);
  await frame(tab).getByRole('heading', { name: 'After the repair' }).waitFor();
  assert.equal(replies, 1);
  assert.equal((await f.launches()).length, 1);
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
    if (changed || route.request().postDataJSON()?.tool !== 'agent.reply.start') return route.fallback();
    changed = true;
    await f.write(runtime(runtimeError, '// independent source change before admission'));
    await route.fallback();
  };
  await tab.route(endpoint, stale);
  const [staleReply] = await Promise.all([responseFor(tab, 'agent.reply.start'), action(tab).click()]);
  assert.equal(staleReply.ok(), false, 'Stale offer must fail before a stream starts');
  await tab.unroute(endpoint, stale);
  assert.deepEqual(await f.launches(), []);

  for (const [index, nextError] of [runtimeError, runtimeError + ' (changed)'].entries()) {
    // Reload starts a new Preview report. Check the offer only after that report reaches the shell.
    const [reloadReport] = await Promise.all([responseFor(tab, 'workspace.preview_errors'), tab.reload()]);
    assert.equal(reloadReport.ok(), true);
    await requireOffer(tab, 'Fresh independent failure must rearm');
    // A successful compile still has a startup error on this new repair-created revision.
    const candidate = runtime(nextError, '// repair candidate ' + index);
    await f.script(earlierSave, [{ toolId: 'workspace.write_files', input: { files: { [path]: candidate } } }]);
    const reported = responseFor(tab, 'workspace.preview_errors');
    const first = clickRepair(tab);
    const response = await responseFor(tab, 'agent.reply.start');
    // Replay the actual button request while the admitted engine is still working.
    const { input } = response.request().postDataJSON();
    const { runId } = await response.json();
    const repeat = replyId => f.request('agent.reply.start', { ...input, replyId });
    assert.equal((await repeat(randomUUID())).ok, false, 'An active repair must not admit a repeated click');
    const resent = await repeat(input.replyId);
    assert.equal((await resent.json()).runId, runId, 'A resent request must name the run it already started');
    await first;
    assert.equal((await f.read()).files[path], candidate, 'A repair turn can save more than once');
    await reported;
    assert.equal((await repeat(randomUUID())).ok, false, 'A finished repair must not admit the spent offer');
    assert.equal((await f.request('agent.reply', input, 'text/event-stream')).ok, false, 'Only the saved chat run may repair');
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

test('a Fix it reply is saved like any chat reply: keys hidden, and followed again after a reload', timeout, async t => {
  const f = await setup(t);
  const tab = await buildFailure(f);
  await requireOffer(tab, 'Saved build failure');
  const token = 'ghp_' + randomUUID().replaceAll('-', '') + 'ABCD';
  await f.script(render(token));
  // Drop the page while the repair works. The run belongs to the shell, not to the page that asked.
  const started = responseFor(tab, 'agent.reply.start');
  await action(tab).click();
  const response = await started;
  assert.equal(response.status(), 202);
  const { runId } = await response.json();
  const { threadId, replyId } = response.request().postDataJSON().input;
  const followed = responseFor(tab, 'agent.reply.follow');
  await tab.reload();
  assert.equal((await followed).request().postDataJSON().input.runId, runId, 'The reopened page must follow the same run');
  let reply;
  for (const until = Date.now() + 20_000; Date.now() < until;) {
    reply = (await f.call('chat.messages', { appId: f.id, id: threadId })).find(row => row.id === replyId);
    if (reply?.runStatus === 'succeeded') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(reply?.runStatus, 'succeeded');
  assert.ok(reply.events.some(event => event.kind === 'tool_use'), 'The saved reply lost its steps');
  assert.ok(!JSON.stringify(reply).includes(token), 'The saved reply shows a key');
  assert.ok((await f.read()).files[path].includes(token), 'Hiding a key in the chat must not change the file');
  assert.equal((await f.launches()).length, 1);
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

test('An Expo app builds with no Expo web export and offers no export repair', timeout, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5750-5759');
  const f = await actionFixture(t, { scratchRoot, previewListeners: true, selectFixtureModel: model });
  const { id } = await f.call('apps.create', { name: 'Expo build fixture', platform: 'expo' });
  // The phone preview still needs the approved SDK download, so Preview keeps asking for it first.
  assert.equal((await f.call('workspace.preview', { id })).needsExpoSdk, true);
  const sdk = join(f.profile, 'expo', 'sdk-' + expoDependencies.expo);
  await fakeExpoInstall(sdk, { cli: 'throw new Error("Unexpected real Expo invocation");' });
  const revision = (await f.call('workspace.read_source', { id })).revision;
  await f.call('workspace.write_files', { id, revision, files: { [expoPath]: expoGood, 'core/hooks.ts': 'export {};\n' } });
  const built = await f.request('workspace.build', { id });
  assert.equal(built.ok, true, await built.clone().text());
  const view = await f.call('workspace.preview', { id });
  assert.equal(view.artifact, null, 'A Mobile app has no web artifact');
  assert.equal(view.error, undefined);
  assert.equal(view.needsExpoSdk, undefined);
  const tab = await f.page();
  await tab.goto(f.url + '/workspace?app=' + id);
  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  await tab.getByRole('region', { name: 'Real phone preview' }).waitFor();
  assert.equal(await action(tab).count(), 0, 'No web-export failure exists to repair');
  assert.deepEqual(expoRuns, [], 'Neither the write, the build nor Preview may run expo export');
});

test('No Mobile starter or example ships a script that exports the phone app for the web', async () => {
  const starter = JSON.parse(expoFacesFiles['package.json']).scripts ?? {};
  const before = JSON.parse(expoAppFiles['package.json']).scripts ?? {};
  const linked = JSON.parse(await readFile(new URL('../../../examples/linked-task-list/package.json', import.meta.url), 'utf8')).scripts ?? {};
  for (const [where, scripts] of [['Mobile starter', starter], ['pre-2b Mobile starter', before], ['linked example', linked]]) {
    for (const [name, command] of Object.entries(scripts)) {
      assert.doesNotMatch(command, /expo (export|start)[^&|;]*--(platform )?web/, `${where} script ${name} must not build the phone app for the web: ${command}`);
    }
  }
});

// Spec web-mobile-both: a Mobile app runs only in Expo Go, so its starter carries no web runtime or web config.
test('The Mobile starter installs no web packages and has no Expo web config', () => {
  for (const name of ['react-dom', 'react-native-web']) {
    assert.equal(Object.hasOwn(expoDependencies, name), false, `The Mobile SDK must not install ${name}`);
    assert.equal(Object.hasOwn(JSON.parse(expoFacesFiles['package.json']).dependencies, name), false, `The Mobile starter must not list ${name}`);
  }
  assert.equal(JSON.parse(expoFacesFiles['mobile/app.json']).expo.web, undefined, 'The Mobile starter app.json must have no web block');
  // One React, pinned to Expo's.
  assert.equal(expoDependencies.react, '19.3.0');
  // Phone screens use the universal @expo/ui import first, at the version Expo SDK 58 bundles.
  assert.equal(expoDependencies['@expo/ui'], '~58.1.0');
});

test('Fix it launches the committed model when a second window changes the picker before admission', timeout, async t => {
  const f = await setup(t);
  const tab = await buildFailure(f);
  await f.script(repaired);
  const nextModel = 'claude-opus-4-5';
  await tab.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool !== 'agent.reply.start') return route.fallback();
    const settings = f.url + '/api/ai-providers/settings';
    const previous = await (await fetch(settings)).json();
    const next = { ...previous, localCli: { ...previous.localCli, modelByAgentId: { claude: nextModel } } };
    const changed = await fetch(settings, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ previous, next }) });
    assert.equal(changed.status, 200);
    return route.fallback();
  });
  const input = await clickRepair(tab);
  assert.equal(input.selection.model, model);
  const [launch] = await f.launches();
  assert.ok(launch.args.includes(nextModel), 'used the stale picker value');
});
