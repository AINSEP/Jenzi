import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { bindStorageRetention } from '../server/composition/retention.ts';
import { createObservability } from '../server/composition/observability.ts';

const day = 86_400_000;

async function writeOld(path: string, now: number) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, 'fixture');
  const time = new Date(now - 61 * day);
  await utimes(path, time, time);
}

test('defaults to 60 days, persists a disabled policy and cleans only owned diagnostic files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'storage-retention-'));
  const now = Date.now();
  const crashDumps = join(root, 'dumps');
  const cache = join(root, 'expo', 'metro-cache', 'bucket');
  const logs = join(root, 'observability');
  const archive = 'incidents.jsonl.1';
  const cutoffs: number[] = [];
  const failures: Error[] = [];
  const ports = { crashDumps, now: () => now,
    pruneTrace: async (before: number) => { cutoffs.push(before); return 0; },
    reportError: (error: Error) => failures.push(error),
  };
  const { get, set, runner } = bindStorageRetention(root, ports);
  try {
    const kept = ['apps/source.ts', 'chats.sqlite', 'key', 'approval'];
    await Promise.all([...kept, 'dumps/old.dmp', 'dumps/unknown.txt', 'expo/metro-cache/bucket/old', 'observability/' + archive]
      .map(name => writeOld(join(root, name), now)));
    await writeFile(join(cache, 'recent'), '');
    await symlink(join(root, 'apps'), join(cache, 'external'), 'dir');
    expect(get()).toEqual({ enabled: true, days: 60 });
    expect(() => set({ enabled: true, days: 1.5 })).toThrow();
    expect(() => set({ enabled: true, days: 36_501 })).toThrow();
    set({ enabled: false, days: 30 });
    expect(bindStorageRetention(root, ports).get()).toEqual({ enabled: false, days: 30 });
    await runner.runOnce({ dryRun: false });
    expect(await readdir(logs)).toContain(archive);
    expect(cutoffs).toEqual([]);

    set({ enabled: true, days: 60 });
    await runner.runOnce({ dryRun: false });
    expect(cutoffs).toEqual([now - 60 * day]);
    expect(failures).toEqual([]);
    expect(await readdir(crashDumps)).toEqual(['unknown.txt']);
    expect((await readdir(cache)).sort()).toEqual(['external', 'recent']);
    expect(await readdir(logs)).toEqual([]);
    expect(await readdir(join(root, 'apps'))).toEqual(['source.ts']);
    expect(await readdir(root)).toEqual(expect.arrayContaining(kept.slice(1)));
  } finally {
    await runner.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test('removes a whole incident log only once nothing was written to it since the cutoff, and keeps writing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'incident-retention-'));
  const observability = await createObservability(root);
  try {
    const file = join(root, 'observability', 'incidents.jsonl');
    await mkdir(dirname(file), { recursive: true });
    const row = (message: string, daysAgo: number) => JSON.stringify({
      seq: 1, at: new Date(Date.now() - daysAgo * day).toISOString(), message, source: 'server', level: 'error',
    }) + '\n';
    await writeFile(file, row('older-row-in-a-live-file', 90) + row('recent-active', 1));
    await writeFile(file + '.1', row('expired-archive', 90));
    const old = new Date(Date.now() - 61 * day);
    await utimes(file + '.1', old, old);

    await observability.retention.runner.runOnce({ dryRun: false });
    observability.recordDesktopCrash({ processType: 'renderer', reason: 'crashed', exitCode: 9 });
    expect(observability.source().read().entries.map(({ message }) => message)).toEqual([
      'older-row-in-a-live-file', 'recent-active', expect.stringContaining('exit code 9'),
    ]);
  } finally {
    await observability.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('the first cleanup runs when the shell starts it, without waiting a day', async () => {
  const root = await mkdtemp(join(tmpdir(), 'storage-retention-start-'));
  const cutoffs: number[] = [];
  const now = Date.now();
  const retention = bindStorageRetention(root, { now: () => now, reportError: error => { throw error; },
    pruneTrace: async before => { cutoffs.push(before); return 0; } });
  try {
    retention.start();
    await expect.poll(() => cutoffs).toEqual([now - 60 * day]);
  } finally {
    await retention.runner.stop();
    await rm(root, { recursive: true, force: true });
  }
});
