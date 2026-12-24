import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createObservability } from '../server/composition/observability.ts';
import { actionFixture } from './action-fixture.mjs';

test('a scripted tool failure can be replayed by its returned incident ID', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-trace-'));
  // Keep the failed call in the shard artifact when CI provides a throwaway database.
  const path = process.env.GITHUB_ACTIONS ? process.env.JENZI_TRACE_SQLITE : join(dir, 'trace.sqlite');
  assert.ok(path, 'CI must replay the same SQLite file it uploads');
  const scenario = process.env.JENZI_TRACE_SCENARIO || 'failed-tool';
  const previous = { JENZI_TRACE_SQLITE: process.env.JENZI_TRACE_SQLITE, JENZI_TRACE_SCENARIO: process.env.JENZI_TRACE_SCENARIO };
  Object.assign(process.env, { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario });
  try {
    const toolId = 'diagnostics.memory.get';
    let calls = 0;
    const fixture = await actionFixture(t, { sandbox: true, shellOptions: {
      async readMemorySnapshot() { calls++; throw new Error('Synthetic sampler failure'); },
    } });
    const { results: [read, result] } = await fixture.turn([
      { toolId: 'appearance.get', input: {}, read: true }, { toolId, input: {}, read: true }]);
    assert.notEqual(read.isError, true);
    assert.equal(calls, 1);
    assert.equal(result.isError, true);
    const incident = JSON.stringify(result.content).match(/ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/)?.[0];
    assert.ok(incident, 'The tool API did not return an incident reference');
    assert.notEqual(incident, 'ERR-0000-0000-0000-0000');
    assert.ok(existsSync(path), 'The shell did not create the trace database');
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db.prepare('SELECT trace_id, span_id FROM errors WHERE error_id = ? AND app = ? AND scenario = ?')
        .get(incident, 'jenzi', scenario);
      assert.ok(row?.trace_id && row.span_id, 'Missing correlated incident');
      assert.ok(db.prepare('SELECT 1 FROM spans WHERE trace_id = ? AND span_id = ? AND app = ? AND scenario = ?')
        .get(row.trace_id, row.span_id, 'jenzi', scenario), 'Missing incident span');
      for (const table of ['runs', 'turns']) {
        assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE trace_id = ? AND app = ? AND scenario = ?`)
          .get(row.trace_id, 'jenzi', scenario), 'Missing ' + table);
      }
      const tool = db.prepare('SELECT is_error, input_text, output_text FROM tool_calls WHERE trace_id = ? AND name = ? AND app = ? AND scenario = ?')
        .get(row.trace_id, toolId, 'jenzi', scenario);
      assert.equal(tool?.is_error, 1);
      if (process.env.GITHUB_ACTIONS) {
        assert.equal(tool.input_text, null);
        // Jini keeps a failed tool's safe message even when bodies are not captured. The cause stays out of it.
        assert.ok(tool.output_text?.includes(incident), 'The trace does not say which incident the tool returned');
        assert.doesNotMatch(tool.output_text, /Synthetic sampler failure/);
        const succeeded = db.prepare('SELECT is_error, input_text, output_text, output_chars FROM tool_calls WHERE trace_id = ? AND name = ?')
          .get(row.trace_id, 'appearance.get');
        assert.equal(succeeded?.is_error, 0);
        assert.ok(succeeded.output_chars > 0, 'The successful call returned nothing to withhold');
        assert.equal(succeeded.input_text, null);
        assert.equal(succeeded.output_text, null, 'The trace kept a successful result without full capture');
        assert.equal(db.prepare('SELECT input_text FROM runs WHERE trace_id = ?').get(row.trace_id).input_text, null);
      }
    } finally { db.close(); }

    const manifest = createRequire(import.meta.url).resolve('@jini-ai/provider-plugins/observability-sqlite-trace');
    const reader = join(dirname(manifest), 'trace-run.mjs');
    const timeline = JSON.parse(execFileSync(process.execPath, [reader, path, '--incident', incident, '--json'],
      { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } }));
    assert.ok(timeline.run.length);
    const callsInTrace = timeline.events.filter(event => event.kind === 'tool_call' && event.name === toolId);
    assert.deepEqual(callsInTrace.map(event => event.is_error), [1]);
    assert.ok(timeline.events.some(event => event.kind === 'error' && event.error_id === incident));
    t.diagnostic(JSON.stringify(timeline.events.map(({ kind, name, error_id }) => ({ kind, name, error_id }))));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    t.after(() => rm(dir, { recursive: true, force: true }));
  }
});

test('an unsafe trace path leaves the profile intact and local reporting usable', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-trace-path-'));
  const profile = join(dir, 'profile');
  const previous = process.env.JENZI_TRACE_SQLITE;
  t.after(async () => {
    if (previous === undefined) delete process.env.JENZI_TRACE_SQLITE;
    else process.env.JENZI_TRACE_SQLITE = previous;
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(profile);
  const app = join(profile, 'app.sqlite');
  const db = new DatabaseSync(app);
  try { db.exec('CREATE TABLE app_data (value TEXT); PRAGMA user_version = 42'); }
  finally { db.close(); }
  const alias = join(dir, 'alias.sqlite');
  await symlink(app, alias);
  for (const path of [app, alias]) {
    process.env.JENZI_TRACE_SQLITE = path;
    const local = await createObservability(profile);
    assert.equal(local.sqlite, undefined);
    const { errorId } = local.reporter.record({ error: new Error('Synthetic failure'), operation: 'test', step: 'Check local log' });
    assert.ok(local.source().read().entries.some(entry => entry.errorId === errorId));
  }
  const check = new DatabaseSync(app, { readOnly: true });
  try {
    assert.equal(check.prepare('PRAGMA user_version').get().user_version, 42);
    assert.deepEqual(check.prepare('SELECT name FROM sqlite_master').all().map(row => row.name), ['app_data']);
  } finally { check.close(); }
});
