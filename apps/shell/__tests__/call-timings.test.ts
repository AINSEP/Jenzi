import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { timedClients } from '../server/composition/call-timings.ts';
import { createObservability } from '../server/composition/observability.ts';

it('records how long an outbound call took without its path, query or headers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-timing-'));
  const trace = join(dir, 'trace.sqlite');
  vi.stubEnv('JENZI_TRACE_SQLITE', trace);
  vi.stubEnv('JENZI_TRACE_SCENARIO', 'call-timings');
  try {
    const observability = await createObservability(join(dir, 'data'));
    const client = timedClients(observability.outbound)({
      send: async () => ({ status: 201, headers: {}, bodyText: '', bodyTruncated: false }),
    });
    await client.send({ request: { method: 'GET', url: 'https://api.example.test/private-path?token=hidden-query-value',
      headers: { authorization: 'Bearer hidden-header-value' }, timeoutMs: 1000 } });
    await observability.close();
    const db = new DatabaseSync(trace, { readOnly: true });
    try {
      const rows = db.prepare("SELECT * FROM spans WHERE kind = 'http.outbound'").all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ name: 'GET api.example.test', outcome: '201' });
      expect(Number(rows[0]!.ended_at)).toBeGreaterThanOrEqual(Number(rows[0]!.started_at));
      expect(JSON.stringify(rows)).not.toMatch(/hidden-|private-path/);
    } finally { db.close(); }
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
