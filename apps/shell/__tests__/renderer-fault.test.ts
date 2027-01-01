import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { createObservability } from '../server/composition/observability.ts';

it('links the page incident and receipt to the saved renderer operation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-renderer-'));
  const trace = join(dir, 'trace.sqlite');
  vi.stubEnv('JENZI_TRACE_SQLITE', trace);
  vi.stubEnv('JENZI_TRACE_SCENARIO', 'renderer-fault');
  try {
    const obs = await createObservability(join(dir, 'data'));
    const receipt = await Promise.resolve().then(() => obs.recordRendererFault({ route: '/admin/settings' }))
      .finally(() => obs.close());
    const row = JSON.parse((await readFile(join(dir, 'data', 'observability', 'incidents.jsonl'), 'utf8')).trim());
    expect.soft(row).toMatchObject({ source: 'page', errorId: receipt.errorId, traceId: receipt.ingressId });
    const db = new DatabaseSync(trace, { readOnly: true });
    try {
      const span = db.prepare('SELECT name, failed FROM spans WHERE trace_id = ? AND span_id = ?')
        .get(receipt.ingressId, row?.spanId ?? '');
      expect(span).toMatchObject({ name: 'jenzi.ui', failed: 1 });
    } finally { db.close(); }
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
