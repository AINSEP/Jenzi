import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { expoDependencies } from '../server/starter.ts';
import { clickRepair, repairAction, scriptReactRepair } from './fixtures/preview-repair.mjs';

async function fixture(t, platform) {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true, selectFixtureModel: 'claude-sonnet-4-5' });
  const { id } = await f.call('apps.create', { name: 'Face test', platform });
  const read = () => f.call('workspace.read_source', { id });
  const save = async (path, content) => f.call('workspace.save_file', { id, revision: (await read()).revision, path, content });
  return { ...f, id, read, save, open: () => f.page('/workspace?app=' + id + '&tab=preview') };
}

test('Vue offers one owner-triggered Fix it for the shown runtime failure', { timeout: 95_000 }, async t => {
  const f = await fixture(t, 'vue');
  const path = 'src/main.js';
  const working = (await f.read()).files[path];
  await f.save(path, working + '\nthrow new Error("Vue fixture failed after mount");');
  const failed = await f.read();
  const tab = await f.page();
  const report = tab.waitForResponse(res => res.url().endsWith('/api/tools/call') &&
    res.request().postDataJSON()?.tool === 'workspace.preview_errors', { timeout: 15_000 });
  await tab.goto(f.url + '/workspace?app=' + f.id + '&tab=preview');
  const response = await report;
  assert.ok(response.ok());
  const input = response.request().postDataJSON().input;
  assert.equal(input.revision, failed.revision.revisionId);
  assert.match(input.report.message, /Vue fixture failed after mount/);
  await repairAction(tab).waitFor({ timeout: 10_000 });
  assert.deepEqual(await f.read(), failed);
  const fixed = working.replace('Vue starter', 'Vue repaired');
  await scriptReactRepair(f, f.id, path, fixed);
  const request = await clickRepair(tab);
  await tab.frameLocator('iframe[title="Vue app preview"]').getByRole('heading', { name: 'Vue repaired' }).waitFor();
  assert.equal((await f.read()).files[path], fixed);
  assert.equal((await f.request('agent.reply.start', { ...request, replyId: randomUUID() })).status, 400);
  await repairAction(tab).waitFor({ state: 'hidden', timeout: 5000 });
  const view = { id: f.id, viewId: input.viewId };
  const current = await f.call('workspace.preview', view);
  assert.notEqual(current.artifact.revision, input.revision);
  const shown = { ...view, leaseVersion: current.leaseVersion };
  await f.call('workspace.preview_shown', { ...shown, visible: true });
  await f.call('workspace.preview_errors', input);
  const state = await f.call('workspace.preview_repair_state', { ...shown, windowId: request.windowId });
  assert.equal(state.offer, undefined, 'An old frame cannot offer another repair');
  assert.equal((await f.log()).filter(row => row.toolId === 'workspace.write_files').length, 1);
});

test('linked Web Fix it recovers the shown saved revision and preserves Mobile', { timeout: 95000 }, async t => {
  const f = await fixture(t, 'linked');
  const path = 'web/src/App.tsx';
  const before = await f.read();
  const tab = await f.open();
  const frame = tab.frameLocator('iframe[title="React web preview"]');
  await frame.getByRole('heading', { name: /Small steps/ }).waitFor();
  await f.save(path, 'export function App(){ return <h1>After repair</h1>; }}');
  await repairAction(tab).waitFor({ timeout: 10000 });
  await tab.getByRole('tab', { name: 'Phone', exact: true }).click();
  await tab.getByRole('region', { name: 'Real phone preview' }).waitFor();
  await repairAction(tab).waitFor({ state: 'hidden', timeout: 3500 });
  await tab.getByRole('tab', { name: 'Web', exact: true }).click();
  await repairAction(tab).waitFor({ timeout: 5000 });
  const source = 'export function App(){ return <h1>After repair</h1>; }';
  await scriptReactRepair(f, f.id, path, source);
  const input = await clickRepair(tab);
  await frame.getByRole('heading', { name: 'After repair' }).waitFor();
  const after = await f.read();
  assert.deepEqual(after.files, { ...before.files, [path]: source });
  assert.equal(await tab.locator('.linked-preview').getAttribute('data-revision'), after.revision.revisionId);
  assert.equal((await f.request('agent.reply.start', { ...input, replyId: randomUUID() })).status, 400);
});

// The fake Metro sees the real staged files. Only the iOS bundle fails.
const cli = `
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
require('node:http').createServer((req, res) => {
  const os = req.headers['expo-platform'];
  if (req.url === '/' && os) return res.end(JSON.stringify({launchAsset:{url:'http://127.0.0.1:'+port+'/index.bundle?platform='+os}}));
  if (req.url.includes('bundle')) {
    const source = require('node:fs').readFileSync('src/App.tsx','utf8');
    if (os === 'ios' && source.includes('BROKEN')) { res.statusCode = 500; return res.end('BROKEN in mobile/src/App.tsx'); }
    return res.end(source);
  }
  res.end('packager-status:running');
}).listen(port,'127.0.0.1',()=>console.log('Waiting on http'));
`;

test('Phone marks stale QR, checks both bundles, repairs the saved failure once and rechecks on request', { timeout: 105000 }, async t => {
  const f = await fixture(t, 'expo');
  const { id } = f;
  await fakeExpoInstall(join(f.profile, 'expo', 'sdk-' + expoDependencies.expo), { cli });
  const path = 'mobile/src/App.tsx';
  const source = 'export default function App(){return null}';
  const first = await f.call('workspace.write_files', { id, revision: (await f.read()).revision, files: { [path]: source, 'core/hooks.ts': 'export {}' } });
  const tab = await f.open();
  const panel = tab.getByRole('region', { name: 'Real phone preview' });
  const qr = panel.getByRole('img', { name: 'Phone preview QR code' });
  await qr.waitFor({ timeout: 15000 });
  await f.save(path, source + ' BROKEN');
  const restart = panel.getByRole('button', { name: 'Restart phone preview' });
  await restart.waitFor({ timeout: 7000 });
  assert.equal(await panel.getAttribute('data-checked-revision'), first.revision.revisionId);
  const status = await f.turn([{ toolId: 'workspace.phone_qr', input: { action: 'status' } }], id);
  assert.equal(toolOutput(status.results[0], 'workspace.phone_qr').stale, true);
  await restart.click();
  await repairAction(tab).waitFor({ timeout: 10000 });
  assert.equal(await qr.count(), 0);
  await panel.getByRole('button', { name: 'Open last checked version' }).waitFor();
  await scriptReactRepair(f, id, path, source + '\n// recovered');
  const input = await clickRepair(tab);
  assert.equal((await f.request('agent.reply.start', { ...input, replyId: randomUUID() })).status, 400);
  const repair = (await f.log()).findLast(row => row.args);
  const overlay = repair.args.join('\n') + '\n' + repair.prompt;
  assert.match(overlay, /renders real native UI from React/);
  assert.match(overlay, /Before picking any UI component, check/);
  assert.match(overlay, /Use the registered tools and their normal approvals/);
  assert.doesNotMatch(overlay, /Available Expo skills:/);
  const after = await f.read();
  assert.match(after.files[path], /recovered/);
  await panel.getByRole('button', { name: /Show phone preview|Restart phone preview|^Retry$/ }).click();
  await qr.waitFor();
  assert.equal(await panel.getAttribute('data-checked-revision'), after.revision.revisionId);
  assert.equal((await f.call('workspace.turns', { id })).filter(row => row.previewRepair).length, 1);
});

test('a cold phone SDK cannot hide a failed linked Web build', { timeout: 75000 }, async t => {
  const f = await fixture(t, 'linked');
  await f.save('web/src/App.tsx', 'export function App(){return <h1>Unbalanced</h1>; }}');
  const attempted = await f.turn([{ toolId: 'workspace.build', input: {} }], f.id);
  assert.ok(attempted.results[0].isError, 'The compile error should reach the agent');
});
