import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a scripted tool failure can be replayed by its returned incident ID', { timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-trace-'));
  // Keep the failed call in the shard artifact when CI provides a throwaway database.
  const path = process.env.GITHUB_ACTIONS && process.env.JENZI_TRACE_SQLITE || join(dir, 'trace.sqlite');
  const scenario = process.env.JENZI_TRACE_SCENARIO || 'failed-tool';
  const previous = { JENZI_TRACE_SQLITE: process.env.JENZI_TRACE_SQLITE, JENZI_TRACE_SCENARIO: process.env.JENZI_TRACE_SCENARIO };
  Object.assign(process.env, { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario });
  try {
    const toolId = 'diagnostics.memory.get';
    let calls = 0;
    const fixture = await actionFixture(t, { sandbox: true, shellOptions: {
      async readMemorySnapshot() { calls++; throw new Error('Synthetic sampler failure'); },
    } });
    const { results: [result] } = await fixture.turn([{ toolId, input: {}, read: true }]);
    assert.equal(calls, 1);
    assert.equal(result.isError, true);
    const incident = JSON.stringify(result.content).match(/ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/)?.[0];
    assert.ok(incident, 'The tool API did not return an incident reference');
    assert.ok(existsSync(path), 'The shell did not create the trace database');
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db.prepare('SELECT trace_id, span_id FROM errors WHERE error_id = ? AND app = ? AND scenario = ?')
        .get(incident, 'jenzi', scenario);
      assert.ok(row?.trace_id && row.span_id, 'Missing correlated incident');
      for (const table of ['runs', 'turns', 'spans']) {
        assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE trace_id = ? AND app = ? AND scenario = ?`)
          .get(row.trace_id, 'jenzi', scenario), 'Missing ' + table);
      }
      assert.ok(db.prepare('SELECT 1 FROM tool_calls WHERE trace_id = ? AND name = ? AND app = ? AND scenario = ?')
        .get(row.trace_id, toolId, 'jenzi', scenario));
    } finally { db.close(); }

    const manifest = createRequire(import.meta.url).resolve('@jini-ai/provider-plugins/observability-sqlite-trace');
    const reader = join(dirname(manifest), 'trace-run.mjs');
    const timeline = JSON.parse(execFileSync(process.execPath, [reader, path, '--incident', incident, '--json'],
      { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } }));
    assert.ok(timeline.run.length);
    assert.ok(timeline.events.some(event => event.kind === 'tool_call' && event.name === toolId));
    assert.ok(timeline.events.some(event => event.kind === 'error' && event.error_id === incident));
    t.diagnostic(JSON.stringify(timeline.events.map(({ kind, name, error_id }) => ({ kind, name, error_id }))));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
