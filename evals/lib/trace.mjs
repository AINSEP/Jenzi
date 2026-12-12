import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const shell = createRequire(new URL('../../apps/shell/package.json', import.meta.url));

export function replay(path, incident, traceId) {
  const manifest = shell.resolve('@jini-ai/provider-plugins/observability-sqlite-trace');
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  return `node ${quote(join(dirname(manifest), 'trace-run.mjs'))} ${quote(path)} ${incident ? "--incident " + incident : "--trace " + traceId}`;
}

// One shell, one writer, sequential turns. Never credit an earlier case's good run or incident.
export function openTrace(path, scenario) {
  let db; // The provider creates its file on the first event.
  const rows = (sql, ...args) => (db ??= new DatabaseSync(path, { readOnly: true })).prepare(sql).all('jenzi', scenario, ...args);
  const where = 'app = ? AND scenario = ?';
  return {
    close: () => db?.close(),
    mark: () => !existsSync(path) ? { run: 0, error: 0 } : ({
      run: rows(`SELECT coalesce(max(rowid),0) n FROM runs WHERE ${where}`)[0].n,
      error: rows(`SELECT coalesce(max(rowid),0) n FROM errors WHERE ${where}`)[0].n,
    }),
    since({ run, error }) {
      if (!existsSync(path)) return { runs: [], errors: [] };
      const runs = rows(`SELECT trace_id, run_id, agent_id, model, outcome, error_message FROM runs
        WHERE ${where} AND rowid > ? AND agent_id IS NOT NULL ORDER BY rowid`, run);
      for (const row of runs) {
        row.turns = rows(`SELECT model FROM turns WHERE ${where} AND trace_id = ? ORDER BY turn_index`, row.trace_id);
        row.tools = rows(`SELECT name, is_error FROM tool_calls WHERE ${where} AND trace_id = ? ORDER BY started_at`, row.trace_id);
      }
      const errors = rows(`SELECT error_id, message FROM errors WHERE ${where} AND rowid > ? ORDER BY rowid`, error);
      return { runs, errors };
    },
  };
}

/**
 * Extract positive runtime model receipts from the translated event stream.
 * Only explicit status/model shapes count; a request echo or a default model
 * name is never inferred from an arbitrary event.
 */
export function observedModelReceipts(events = []) {
  const receipts = [];
  for (const event of events) {
    const data = event?.data ?? event;
    if (!data || typeof data !== 'object') continue;
    const model = data.kind === 'status' && (data.status === 'model' || data.label === 'model')
      ? data.model ?? data.value ?? data.detail
      : data.kind === 'model' ? data.model ?? data.value : undefined;
    if (typeof model === 'string' && model.trim()) receipts.push({ model: model.trim(), runId: data.runId });
  }
  return receipts;
}

/**
 * Verify the run/turn rows and, for OpenCode, a positive observed model.
 * SQLite model fields can echo the requested setting, so they are necessary
 * but not sufficient there. Missing or mixed receipts fail closed.
 */
export function verifyTrace(runs, { engine, model }, { observed = [] } = {}) {
  assert.ok(runs.length, 'No AI run in the SQLite trace');
  for (const row of runs) {
    assert.equal(row.agent_id, engine, 'Trace engine differs from picker');
    assert.equal(row.model, model, 'Trace model differs from picker');
    for (const turn of row.turns) assert.equal(turn.model, model, 'Model turn differs from picker');
  }
  assert.equal(runs.at(-1).outcome, 'succeeded');
  assert.ok(runs.at(-1).turns.length, 'Missing model turn in trace');
  if (engine !== 'opencode') return;
  const sameRun = observed.filter(receipt => !receipt.runId || runs.some(row => row.run_id === receipt.runId));
  const seen = sameRun.map(receipt => receipt.model);
  assert.ok(sameRun.length && sameRun.every(receipt => receipt.model === model),
    'No positive OpenCode model receipt for this run (' + (seen.length ? 'observed ' + [...new Set(seen)].join(', ') : 'missing_observed_model') +
    '). The pinned 0.7.16 event surface must expose message.updated status/model; without that Jini upstream contract the live case fails closed.');
}
