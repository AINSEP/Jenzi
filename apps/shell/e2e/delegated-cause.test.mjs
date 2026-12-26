import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { startShell } from '../server/start.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { phoneDev } from './fixtures/phone-dev.mjs';
import { readQr } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const files = {
  'core/ledger/hooks.ts': 'import { balance } from "./logic";\nexport const total = balance();\n',
  'core/ledger/data.ts': 'export const token = "fixture-private-value";\n',
  'web/src/App.tsx': 'import { total } from "../../core/ledger/hooks";\nexport function App(){return <p>{total}</p>}\n',
};
const failureText = result => result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');

function assertPrivate(fx, text) {
  assert.ok(!text.includes(fx.profile) && !text.includes(fx.scratch), 'Leaked an absolute fixture path');
  assert.ok(!/fixture-private-value|\/Users\/fixture-owner|data:image|iVBORw0KGgo/.test(text), 'Leaked private content');
}

async function incidentLog(fx) {
  const raw = await readFile(join(fx.profile, 'observability', 'incidents.jsonl'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  assertPrivate(fx, raw);
  return raw.trim().split('\n').filter(Boolean).map(JSON.parse);
}

test('owner Stop during a running delegated command is cancellation, not an incident', { timeout: 90_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Stop a run', platform: 'vue' });
  const root = join(fx.profile, id, 'files');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  manifest.scripts.test = 'node src/verify.js';
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  const marker = join(fx.scratch, 'started');
  await writeFile(join(root, 'src/verify.js'), `
    import { writeFileSync, existsSync } from 'node:fs';
    const path = ${JSON.stringify(marker)};
    writeFileSync(path, 'running');
    const stop = Date.now() + 20000;
    while (Date.now() < stop && !existsSync(path + '.done')) await new Promise(resolve => setTimeout(resolve, 100));
  `);
  const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const steps = [{ toolId: 'workspace.run_tests', input: {} }];
  await dock.locator('textarea.jini-composer-input').fill('Run tests. Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url'));
  const posted = tool => res => res.request().method() === 'POST' && res.url().endsWith('/api/tools/call')
    && res.request().postDataJSON()?.tool === tool;
  const [start] = await Promise.all([tab.waitForResponse(posted('agent.reply.start')),
    dock.getByRole('button', { name: 'Send', exact: true }).click()]);
  assert.equal(start.status(), 202);
  const { threadId, replyId } = start.request().postDataJSON().input;
  const card = tab.locator('[data-card-id]');
  await card.getByRole('radio', { name: 'Allow once', exact: true }).click();
  const prior = new Set((await incidentLog(fx)).map(row => row.errorId));
  try {
    await card.getByRole('button', { name: 'Continue', exact: true }).click();
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline && !await readFile(marker, 'utf8').catch(() => '')) await tab.waitForTimeout(100);
    assert.equal(await readFile(marker, 'utf8'), 'running');
    const [stop] = await Promise.all([tab.waitForResponse(posted('agent.reply.stop')),
      dock.getByRole('button', { name: 'Stop run', exact: true }).click()]);
    assert.ok(stop.ok());
    await dock.locator('[data-run-status="canceled"]').last().waitFor({ timeout: 12_000 });
    const run = await fx.call('agent.reply.status', { id, threadId, replyId });
    assert.equal(run.status, 'canceled');
    const incidents = (await incidentLog(fx)).filter(row => !prior.has(row.errorId)
      && (row.appId === id || row.message.includes('delegated-tool-execute')));
    assert.deepEqual(incidents.map(row => row.message), []);
  } finally { await writeFile(marker + '.done', 'finish'); }
});

async function safeFailure(fx, id, result, expected) {
  assert.equal(result.isError, true);
  const message = failureText(result);
  assertPrivate(fx, message);
  const incidents = await incidentLog(fx);
  for (const reference of new Set(message.match(/ERR-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}/g) ?? [])) {
    assert.ok(incidents.some(row => row.appId === id && row.errorId === reference), 'Unrecorded app incident ' + reference);
    const toolId = 'system_read_server_logs';
    const { results: [lookup] } = await fx.turn([{ toolId, input: { contains: reference }, read: true }], id);
    assertPrivate(fx, JSON.stringify(lookup));
    assert.deepEqual(toolOutput(lookup, toolId).entries.map(row => row.errorId), [reference]);
  }
  assert.doesNotMatch(message, /ERR-0000-0000-0000-0000|tool could not finish/i);
  assert.match(message, expected);
  return message;
}

test('a delegated Both build failure identifies the missing import and preserves the prior revision',
  { timeout: 105_000 }, async t => {
    useFixturePorts(t, '5790-5799');
    const fx = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: true,
      scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
    const tab = await browserTab(fx);
    const read = { toolId: 'workspace.read', read: true, input: { includeRevision: true } };
    const { results: [created, before, failure, after] } = await fx.send(tab, [
      { toolId: 'apps.create', input: { name: 'Lunch ledger', platform: 'linked' } }, read,
      { toolId: 'workspace.write_files', input: { files } }, read,
    ], 'Create Lunch ledger and save the batch, then check its revision.');
    const { id } = toolOutput(created, 'apps.create');
    const initial = toolOutput(before, 'workspace.read').revision;
    assert.ok(initial?.revisionId);
    assert.deepEqual(toolOutput(after, 'workspace.read').revision, initial);
    const saved = await fx.call('workspace.read_source', { id });
    assert.deepEqual(saved.revision, initial);
    assert.ok(!Object.hasOwn(saved.files, 'core/ledger/data.ts'));
    const message = await safeFailure(fx, id, failure, /\.\/logic/);
    assert.match(message, /core\/ledger\/hooks\.ts/);
    assert.match(message, /import|resolv|module|not found/i);
  });

test('both reference spellings find only the real failed save in its own app chat', { timeout: 120_000 }, async t => {
  useFixturePorts(t, '5790-5799');
  const fx = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: true,
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await fx.call('apps.create', { name: 'Ledger', platform: 'linked' });
  const other = await fx.call('apps.create', { name: 'Unrelated app' });
  const before = await fx.call('workspace.read_source', { id });
  const prior = new Set((await incidentLog(fx)).map(row => row.errorId));
  const { results: [failure] } = await fx.turn([{ toolId: 'workspace.write_files', input: { files } }], id);
  assert.equal(failure.isError, true);
  const message = failureText(failure);
  assertPrivate(fx, message);
  const rows = (await incidentLog(fx)).filter(row => row.appId === id && !prior.has(row.errorId)
    && /^ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/.test(row.errorId) && row.errorId !== 'ERR-0000-0000-0000-0000');
  // Exercise both lookups against the persisted incident even if a nested tool lost the reference.
  const reference = (rows.find(row => message.includes(row.errorId)) ?? rows.at(-1))?.errorId;
  assert.ok(reference, 'The failing delegated write did not record an app-scoped incident');
  const toolId = 'system_read_server_logs';
  // Reopen the disposable profile to prove the lookup reads the persisted row, not just the in-memory buffer.
  await fx.restartShell(process.env.JENZI_E2E_REPO_LOCAL === '1'
    ? () => startShell({ repoRoot: join(fx.scratch, 'fixture-repo') }) : undefined);
  const steps = ['reference', 'errorReference', 'contains'].map(key => ({ toolId, read: true, input: { [key]: reference } }));
  const unknown = { toolId, read: true, input: { reference: 'ERR-AAAA-1111-2222-3333' } };
  const own = await fx.turn([...steps, unknown], id);
  const foreign = await fx.turn(steps, other.id);
  assert.equal(own.approvals + foreign.approvals, 0);
  for (const [result, expected] of [
    [own.results[0], [reference]], [own.results[1], [reference]], [own.results[2], [reference]], [own.results[3], []],
    // Another app's chat reads the same installation log.
    [foreign.results[0], [reference]], [foreign.results[1], [reference]], [foreign.results[2], [reference]],
  ]) {
    assertPrivate(fx, JSON.stringify(result));
    const { entries, matched } = toolOutput(result, toolId);
    assert.equal(matched, expected.length);
    assert.deepEqual(entries.map(entry => entry.errorId), expected);
    assert.ok(entries.every(entry => entry.appId === id && entry.revision === before.revision.revisionId));
  }
  assert.ok(message.includes(reference), 'The assistant did not receive the recorded reference');
  assert.doesNotMatch(message, /ERR-0000-0000-0000-0000|tool could not finish/i);
  assert.match(message, /\.\/logic/);
  assert.match(message, /core\/ledger\/hooks\.ts/);
  assert.deepEqual(await fx.call('workspace.read_source', { id }), before);
  const saved = rows.find(row => row.errorId === reference);
  assert.equal(saved.appId, id);
  assert.match(saved.message, /workspace\.write_files/);
  assert.match(saved.message, /\.\/logic/);
  assert.match(saved.message, /core\/ledger\/hooks\.ts/);
  assertPrivate(fx, JSON.stringify(saved));
});

test('an unavailable delegated phone design capture explains setup without displacing another phone',
  { timeout: 90_000 }, async t => {
    const fx = await phoneDev(t, { browser: true });
    const { port } = await fx.start();
    const device = await fx.connect('ios');
    const { id } = await fx.call('apps.create', { name: 'Other phone', platform: 'expo', phoneStarter: true });
    const { id: boardId } = await fx.call('design.board.create', { id, title: 'Prototype' });
    const tab = await fx.sibling(fx.tab, '/workspace?app=' + id + '&tab=code');
    const ownerPage = fx.tab.url(), chatPage = tab.url();
    const { results: [failure] } = await fx.send(tab, [
      { toolId: 'design.preview.capture', input: { boardId, face: 'phone', name: 'Prototype' } },
    ], 'Capture the phone face for this board without changing windows.');
    assert.equal(fx.tab.url(), ownerPage);
    assert.equal(tab.url(), chatPage);
    assert.equal((await fx.launches()).length, 1);
    assert.equal(Number((await readQr(fx.tab, 5000)).port), port);
    assert.deepEqual(device.received, []);
    assert.deepEqual((await fx.call('design.board.open', { id, boardId })).assets, []);
    // The Mobile SDK is installed, but the linked web-capture dependencies are absent.
    const message = await safeFailure(fx, id, failure, /expo|phone|mobile/i);
    assert.match(message, /download|install|approval|setup|set up|dependencies/i);
  });

test('an approved deletion that breaks an import records the delete tool and build cause', { timeout: 105_000 }, async t => {
  await verifyDeletion(t, 'linked', 'web/src/App.tsx');
});

for (const [platform, importer] of [['react', 'web/src/main.jsx'], ['vue', 'src/main.js']]) {
  test('an approved deletion records a missing preview import for ' + platform, { timeout: 105_000 }, async t => {
    await verifyDeletion(t, platform, importer);
  });
}

async function verifyDeletion(t, platform, importer) {
  useFixturePorts(t, '5790-5799');
  const fx = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: true,
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await fx.call('apps.create', { name: 'Source cleanup', platform });
  const dependency = importer.slice(0, importer.lastIndexOf('/') + 1) + 'designs/label.ts';
  const read = () => fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    [dependency]: 'export const label = "Preview";',
    [importer]: platform === 'linked'
      ? 'import { label } from "./designs/label"; export function App() { return <p>{label}</p>; }'
      : 'import { label } from "./designs/label"; document.title = label;',
  } });
  const before = await read();
  const toolId = 'workspace.delete_files';
  const { results: [failure], approvals } = await fx.turn([{ toolId, input: { paths: [dependency] } }], id, {
    onApproval: ({ html }) => {
      assert.ok(html.includes(dependency));
      return 'approve';
    },
  });

  assert.equal(approvals, 1);
  assert.deepEqual(await read(), before);
  assert.equal(failure.isError, true);
  const message = failureText(failure);
  assertPrivate(fx, message);
  assert.match(message, /\.\/designs\/label/);
  const reference = message.match(/ERR-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}/)?.[0];
  assert.ok(reference, 'The failure should give the recorded incident reference');
  const incident = (await incidentLog(fx)).find(row => row.errorId === reference);
  assert.equal(incident?.appId, id);
  assert.equal(incident.revision, before.revision.revisionId);
  assert.ok(incident.message.includes(toolId));
  assert.ok(incident.message.includes('./designs/label'));
  assert.ok(incident.message.includes(importer));
}
