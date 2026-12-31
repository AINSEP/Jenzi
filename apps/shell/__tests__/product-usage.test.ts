import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { createObservability } from '../server/composition/observability.ts';

test('Product usage reads local counts without storing page or app content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'usage-'));
  const shell = await createObservability(dir);
  try {
    shell.withApp({ appId: 'private-app' }, () => {
      for (const page of ['/workspace', '/private-page']) {
        shell.traceSignals?.record({ kind: 'page_paint', page, at: Date.now(),
          firstContentMs: 10, largestContentMs: null });
      }
    });
    await expect.poll(async () => {
      const usage = await shell.traceReader?.readProductUsage?.({ since: 0 });
      return { recording: usage?.recording, counts: usage?.rows.map(({ name, count }) => [name, count]) };
    }).toEqual({ recording: true, counts: [['page_view', 2]] });

    const db = new DatabaseSync(join(dir, 'traces', 'jenzi.sqlite'), { readOnly: true });
    try {
      const events = db.prepare('SELECT * FROM product_events').all();
      expect(events).toHaveLength(2);
      expect(JSON.stringify(events)).not.toMatch(/private|workspace/);
    } finally { db.close(); }
  } finally {
    await shell.close();
    await rm(dir, { recursive: true, force: true });
  }
});
