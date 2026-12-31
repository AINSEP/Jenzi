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
      shell.reporter.record({ error: new Error('Fixture incident'), operation: 'jenzi.test', step: 'Open an app' },
        { tracker: 'skip' });
      shell.recordUsage('app_created');
      shell.recordUsage('chat_message_sent');
      shell.recordUsage('preview_opened');
      shell.recordUsage('publish_started');
      shell.recordUsage('export_started');
      for (const page of ['/workspace', '/private-page']) {
        shell.traceSignals?.record({ kind: 'page_paint', page, at: Date.now(),
          firstContentMs: 10, largestContentMs: null });
      }
    });
    expect(shell.source('private-app').read().entries).toHaveLength(1);
    await expect.poll(async () => {
      const usage = await shell.traceReader?.readProductUsage?.({ since: 0 });
      return { recording: usage?.recording, counts: usage?.rows.map(({ name, count }) => [name, count]) };
    }).toEqual({ recording: true, counts: [
      ['page_view', 2], ['screen_opened', 2], ['app_created', 1], ['app_opened', 1], ['app_started', 1],
      ['chat_message_sent', 1], ['export_started', 1], ['preview_opened', 1], ['publish_started', 1],
    ] });

    const db = new DatabaseSync(join(dir, 'traces', 'jenzi.sqlite'), { readOnly: true });
    try {
      const events = db.prepare('SELECT * FROM product_events').all();
      expect(events).toHaveLength(11);
      expect(JSON.stringify(events)).not.toMatch(/private|workspace/);
    } finally { db.close(); }
  } finally {
    await shell.close();
    await rm(dir, { recursive: true, force: true });
  }
});
