import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { bindDesktopCrashes } from '../composition/desktop/crashes.ts';
import { createObservability } from '../server/composition/observability.ts';

test('persists native renderer and child failures with exit details and omits routine exits', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'desktop-crashes-'));
  const observability = await createObservability(dataDir);
  try {
    const app = new EventEmitter();
    bindDesktopCrashes(app, observability.recordDesktopCrash);
    app.emit('render-process-gone', {}, {}, { reason: 'crashed', exitCode: 9 });
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'oom', exitCode: 12, name: 'private name' });
    app.emit('child-process-gone', {}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 });
    app.emit('render-process-gone', {}, {}, { reason: 'killed', exitCode: 15 });

    const log = await readFile(join(dataDir, 'observability', 'incidents.jsonl'), 'utf8');
    expect(log).not.toContain('private name');
    const rows = observability.source().read().entries;
    expect(rows).toMatchObject([
      { message: expect.stringContaining('renderer process (crashed, exit code 9)'), exitCode: 9 },
      { message: expect.stringContaining('GPU process (oom, exit code 12)'), exitCode: 12 },
    ]);
    expect(log.trim().split('\n')).toHaveLength(2);
  } finally {
    await observability.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
