import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 130_000 };
const fixture = t => actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true });
const inspect = (input = {}) => ({ toolId: 'apps.inspect', input, read: true });
const history = (input = {}) => ({ toolId: 'chat.run_history', input, read: true });
const manifest = 'deps/package.json';
const sourcePath = 'server/usage.ts';
const usage = 'import { animate } from "kuinetic"; export const move = animate;';
const privateValue = 'private-' + randomUUID();
const output = (result, step = inspect()) => toolOutput(result, step.toolId);

async function project(fx, name, version) {
  const { id } = await fx.call('apps.create', { name, platform: 'react' });
  const { revision } = await fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision, files: {
    'web/src/main.jsx': 'export {};',
    [sourcePath]: version ? usage : 'export const move = false;',
  } });
  // Supply only saved dependency records. No registry, install or package scripts.
  const dir = join(fx.profile, id, 'deps');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    dependencies: version ? { kuinetic: version } : {}, scripts: { install: privateValue },
    description: 'kuinetic should not match here', publishConfig: { _authToken: privateValue },
  }));
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify({ transitive: 'kuinetic', privateValue }));
  return id;
}

test('main chat can search every app and read verified source and direct pins while edits are off', timeout, async t => {
  const fx = await fixture(t);
  const a = await project(fx, 'Pass Around', '1.2.3');
  const b = await project(fx, 'Stillwave', '2.0.1');
  const c = await project(fx, 'Other', undefined);
  const before = await fx.call('workspace.read_source', { id: a });
  await fx.call('settings.chat_edits.set', { enabled: false, previous: true });
  const tab = await browserTab(fx, '/chat');
  const initial = tab.url();
  const { results, events } = await fx.send(tab, [
    inspect({ query: 'kuinetic' }), inspect({ id: a }), inspect({ id: a, path: sourcePath }),
    inspect({ id: b, path: manifest }), inspect({ id: a, path: 'deps/package-lock.json' }),
    inspect({ id: a, path: '../' + b + '/deps/package.json' }), inspect({ id: a, path: join(fx.profile, b, manifest) }),
    { toolId: 'workspace.write_files', input: { files: { [sourcePath]: 'export {};' } } },
  ], 'Which of my apps use kuinetic? Check the actual files and tell me where it is declared.');
  const matches = output(results[0]).apps;
  assert.deepEqual(matches.filter(row => row.files.length).map(row => row.id).sort(), [a, b].sort());
  for (const [id, name] of [[a, 'Pass Around'], [b, 'Stillwave']]) {
    const row = matches.find(app => app.id === id);
    assert.equal(row.name, name);
    assert.ok(row.files.includes(sourcePath) && row.files.includes(manifest));
  }
  assert.ok(!matches.find(app => app.id === c)?.files.length);
  const listed = output(results[1]).apps;
  assert.deepEqual(listed.map(app => app.id), [a]);
  assert.ok(listed[0].files.includes('web/src/main.jsx') && listed[0].files.includes(manifest));
  assert.equal(output(results[2]).content, usage);
  assert.deepEqual(JSON.parse(output(results[3]).content), { dependencies: { kuinetic: '2.0.1' } });
  for (const result of results.slice(4)) assert.equal(result.isError, true);
  assert.ok(!JSON.stringify([results, events]).includes(privateValue));
  assert.ok(!events.some(({ kind, data }) => kind === 'window' && data.type === 'navigate'));
  assert.equal(tab.url(), initial);
  assert.deepEqual(await fx.call('workspace.read_source', { id: a }), before);
  proveTool(t, 'apps.inspect', 'lobby');
});

test('app chat and same-turn creation default to their own app and can inspect another one by ID', timeout, async t => {
  const fx = await fixture(t);
  const own = await project(fx, 'Current', '1.2.3');
  const other = await project(fx, 'Sibling', '1.2.4');
  const lookup = [inspect({ query: 'kuinetic' }), inspect({ id: other, path: manifest })];
  const app = await fx.turn(lookup, own);
  assert.deepEqual(output(app.results[0]).apps.map(row => row.id), [own]);
  assert.equal(output(app.results[1]).id, other);
  const created = await fx.turn([{ toolId: 'apps.create', input: { name: 'New', platform: 'react' } },
    inspect(), inspect({ id: other, path: sourcePath }), history(), history({ appId: other })]);
  const { id } = toolOutput(created.results[0], 'apps.create');
  assert.deepEqual(output(created.results[1]).apps.map(row => row.id), [id]);
  assert.equal(output(created.results[2]).content, usage);
  assert.deepEqual(output(created.results[3], history()).runs, []);
  assert.deepEqual(output(created.results[4], history()).runs, []);
  proveTool(t, 'apps.inspect', 'workspace');
});

test('an app dependency symlink cannot become a host file reader', timeout, async t => {
  const fx = await fixture(t);
  const { id } = await fx.call('apps.create', { name: 'Linked file', platform: 'react' });
  const outside = join(fx.scratch, 'foreign.json');
  await writeFile(outside, JSON.stringify({ dependencies: { 'foreign-only-fixture': '1.2.3' } }));
  await mkdir(join(fx.profile, id, 'deps'), { recursive: true });
  await symlink(outside, join(fx.profile, id, manifest));
  const { results } = await fx.turn([inspect({ id, path: manifest }), inspect({ query: 'foreign-only-fixture' })]);
  assert.equal(results[0].isError, true);
  assert.ok(!JSON.stringify(results).includes('foreign-only-fixture'));
});

async function savedRun(fx, id, expected) {
  const { id: threadId } = await fx.call('chat.create', { appId: id });
  const instruction = { failed: 'Fixture fail after tools.', canceled: 'Fixture watchdog idle', succeeded: 'Reply briefly.' };
  const prompt = instruction[expected] + ' ' + privateValue;
  const signal = AbortSignal.timeout(30_000);
  const start = await fx.request('agent.reply.start', { id, threadId, replyId: randomUUID(), prompt, message: prompt,
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' } }, 'application/json', signal);
  assert.equal(start.status, 202);
  const { runId } = await start.json();
  const receipt = { id, threadId, runId };
  const reply = await fx.request('agent.reply.follow', receipt, 'text/event-stream', signal);
  assert.equal(reply.status, 200);
  let end;
  for await (const { event, data } of decodeSseStream({ source: reply.body })) {
    const frame = JSON.parse(data);
    if (expected === 'canceled' && event === 'status' && frame.status === 'running') {
      await fx.call('agent.reply.stop', receipt);
    }
    if (event === 'end') end = frame;
  }
  assert.equal(end?.status, expected);
  return runId;
}

test('main chat reports only this owner’s settled runs with timestamps, app identity and safe terminal errors',
  timeout, async t => {
    const fx = await fixture(t);
    const { id } = await fx.call('apps.create', { name: 'Echo Relay', platform: 'react' });
    const other = await fx.call('apps.create', { name: 'TripTab', platform: 'react' });
    const success = await savedRun(fx, other.id, 'succeeded');
    const failed = await savedRun(fx, undefined, 'failed');
    const canceled = await savedRun(fx, id, 'canceled');
    const foreign = await savedRun(fx, id, 'succeeded');
    // Keep real run IDs, timestamps, scopes and messages. Seed only the two cases that
    // cannot be generated by one local operator and the stock, credential-free CLI.
    const db = new DatabaseSync(join(fx.profile, 'chat-history.sqlite'));
    const token = 'ghp_' + randomUUID().replaceAll('-', '') + 'ABCD';
    const privatePath = '/Users/fixture-operator/Private/network.log';
    try {
      const error = 'Transport closed before the final reply. Authorization: Bearer ' + token + ' at ' + privatePath;
      assert.equal(db.prepare("UPDATE jenzi_chat_run_frames SET data = ? WHERE runId = ? AND kind = 'end'")
        .run(JSON.stringify({ status: 'failed', error }), failed).changes, 1);
      assert.equal(db.prepare('UPDATE jenzi_chat_runs SET owner = ? WHERE runId = ?')
        .run('fixture-other-owner', foreign).changes, 1);
    } finally { db.close(); }

    await fx.call('settings.chat_edits.set', { enabled: false, previous: true });
    const tab = await browserTab(fx, '/chat');
    const { results } = await fx.send(tab, [history(), history({ limit: 1 }), history({ appId: id }),
      history({ owner: 'fixture-other-owner' })], 'What broke in my last runs? Use the saved run IDs and errors.');
    const { runs } = output(results[0], history());
    assert.deepEqual(runs.map(row => [row.runId, row.status]), [
      [canceled, 'canceled'], [failed, 'failed'], [success, 'succeeded'],
    ]);
    assert.equal(runs[0].appId, id);
    assert.equal(runs[0].appName, 'Echo Relay');
    assert.match(runs[0].error, /cancel|stop/i);
    assert.ok(!runs[1].appId);
    assert.match(runs[1].error, /Transport closed before the final reply/i);
    assert.equal(runs[2].appName, 'TripTab');
    for (const row of runs) {
      assert.ok(Number.isSafeInteger(row.startedAt) && row.startedAt > 0);
      assert.ok(Number.isSafeInteger(row.endedAt) && row.endedAt >= row.startedAt);
    }
    for (const result of results.slice(1, 3)) assert.deepEqual(output(result, history()).runs.map(row => row.runId), [canceled]);
    assert.equal(results[3].isError, true);
    for (const marker of [foreign, privateValue, token, privatePath, 'Fixture engine replied.', 'Fixture watchdog idle']) {
      assert.ok(!JSON.stringify(results).includes(marker), 'A run-history response exposed private data');
    }
    proveTool(t, 'chat.run_history', 'lobby');
    const app = await fx.turn([history(), history({ appId: other.id })], id);
    assert.deepEqual(output(app.results[0], history()).runs.map(row => row.runId), [canceled]);
    assert.deepEqual(output(app.results[1], history()).runs.map(row => row.runId), [success]);
    assert.ok(!JSON.stringify(app.results).includes(privateValue), 'A run-history response exposed private data');
    proveTool(t, 'chat.run_history', 'workspace');
  });
