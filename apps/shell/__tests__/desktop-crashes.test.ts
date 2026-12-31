import { startElectronLocalCrashCapture } from '@jini-ai/desktop-host/electron';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { bindDesktopCrashes } from '../composition/desktop/crashes.ts';
import { createObservability, versions } from '../server/composition/observability.ts';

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

test('reads incidents saved before and after the move to Jini’s log writer, with their app facts', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'desktop-crash-formats-'));
  const file = join(dataDir, 'observability', 'incidents.jsonl');
  await mkdir(join(dataDir, 'observability'));
  await writeFile(file, JSON.stringify({ seq: 1, at: new Date().toISOString(), level: 'error', source: 'server',
    message: 'saved earlier', errorId: 'ERR-AAAA-AAAA-AAAA-AAAA', appVersion: '0.0.1', appId: 'old-app', exitCode: 3 }) + '\n' +
    JSON.stringify({ seq: 2, at: new Date().toISOString(), level: 'error', source: 'server', message: 'nested',
      fields: { appVersion: '0.0.2', appId: 'nested-app', exitCode: 4 } }) + '\n');
  const observability = await createObservability(dataDir);
  try {
    observability.withApp({ appId: 'new-app', revision: 'revision-1' }, () => observability.reporter.record(
      { error: new Error('new failure'), operation: 'jenzi.test', step: 'Run a test' }, { tracker: 'skip' }));
    observability.recordDesktopCrash({ processType: 'GPU', reason: 'oom', exitCode: 12 });

    const app = { appVersion: versions.app, jiniVersion: versions.jini };
    expect(observability.source().read().entries).toMatchObject([
      { message: 'saved earlier', appVersion: '0.0.1', appId: 'old-app', exitCode: 3 },
      { message: 'nested', appVersion: '0.0.2', appId: 'nested-app', exitCode: 4 },
      { ...app, appId: 'new-app', revision: 'revision-1' },
      { ...app, exitCode: 12 },
    ]);
    expect(observability.source('old-app').read().entries).toHaveLength(1);
    expect(observability.source('new-app').read().entries).toHaveLength(1);
    expect(observability.source('nested-app').read().entries).toHaveLength(1);
    const saved = (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    // The previous writer's behavior is represented by the nested fixture.
    // The new lines were read from disk, where Jini nests the app facts.
    expect(saved[1]).toMatchObject({ fields: { appVersion: '0.0.2', appId: 'nested-app', exitCode: 4 } });
    expect(saved.at(-2)).toMatchObject({ ...app, appId: 'new-app', revision: 'revision-1' });
    expect(saved.at(-1)).toMatchObject({ ...app, exitCode: 12 });
    for (const row of saved.slice(-2)) expect(row).not.toHaveProperty('fields');
  } finally {
    await observability.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('imports a saved native report into the local trace reader without its dump contents', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'desktop-crash-import-'));
  const directory = join(dataDir, 'crash-dumps');
  const file = join(directory, 'pending', 'ef62c5ac-e1d9-4baa-98e6-4d42063ec014.dmp');
  await mkdir(join(directory, 'pending'), { recursive: true });
  await writeFile(file, 'private dump contents');
  const onFailure = vi.fn();
  const start = vi.fn();
  const observability = await createObservability(dataDir, fatal => {
    startElectronLocalCrashCapture({ fatal, directory, start, onFailure });
  });
  try {
    const result = await observability.traceReader?.readCrashes();
    expect(result?.rows).toMatchObject([{ role: 'desktop-native', reason: 'native-crash' }]);
    expect(JSON.stringify(result)).not.toContain('private dump contents');
    expect(start).toHaveBeenCalledWith({ uploadToServer: false });
    expect(onFailure).not.toHaveBeenCalled();
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await observability.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
