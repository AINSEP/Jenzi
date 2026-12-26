// jini-first: glue — Select the host's disposable data for the shared retention runner.
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { lstat, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createNodeAtomicFilesystem, writeJsonFileAtomic } from '@jini-ai/platform/fs';
import { createRetentionRunner } from '@jini-ai/platform/retention';
import type { StorageRetention } from '../../src/shared/contracts.ts';
import { BadRequest } from '../bad-request.ts';

const day = 86_400_000;
const defaults = { enabled: true, days: 60 };
const fs = createNodeAtomicFilesystem({});

function valid(value: unknown): value is StorageRetention {
  const setting = value as Partial<StorageRetention> | null | undefined;
  return typeof setting?.enabled === 'boolean' && typeof setting.days === 'number'
    && Number.isInteger(setting.days) && setting.days >= 1 && setting.days <= 3650;
}

function readSettings(filePath: string) {
  const stat = lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat) return defaults;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid storage retention settings file.');
  const value: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!valid(value)) throw new Error('Invalid saved storage retention settings.');
  return value;
}

async function directory(path: string) {
  try { return (await lstat(path)).isDirectory(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function removeExpiredFile(path: string, before: number) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.mtimeMs >= before) return 0;
    await unlink(path);
    return 1;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return 0;
  }
}

async function removeOldFiles(root: string, before: number, eligible: (name: string) => boolean, depth = 0): Promise<number> {
  if (!await directory(root)) return 0;
  let removed = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory() && depth > 0) removed += await removeOldFiles(path, before, eligible, depth - 1);
    if (entry.isFile() && eligible(entry.name)) removed += await removeExpiredFile(path, before);
  }
  return removed;
}

type RetentionPorts = {
  pruneIncidents: (before: number) => number;
  pruneTrace: (before: number) => Promise<number>;
  reportError: (error: Error) => void;
  crashDumps?: string;
  now?: () => number;
};

export function bindStorageRetention(dataDir: string, ports: RetentionPorts) {
  const filePath = join(dataDir, 'storage-retention.json');
  const get = () => readSettings(filePath);
  const set = (input: unknown) => {
    if (!valid(input)) throw new BadRequest('Choose a retention period from 1 to 3650 days.');
    const next = { enabled: input.enabled, days: input.days };
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeJsonFileAtomic({ filePath, data: next, fs }, { mode: 0o600, refuseSymlink: true });
    return next;
  };

  function policy(id: string, prune: (before: number) => number | Promise<number>) {
    return {
      id, kind: 'derived' as const,
      async measure() { return { bytes: null }; },
      async sweep({ now }: { now: number }) {
        const { enabled, days } = get();
        const removed = enabled ? await prune(now - days * day) : 0;
        return { removed, freedBytes: null };
      },
    };
  }
  const expo = join(dataDir, 'expo');
  const observability = join(dataDir, 'observability');
  return { get, set, runner: createRetentionRunner({
    policies: [
      policy('incident-log', ports.pruneIncidents),
      policy('trace', ports.pruneTrace),
      // Only atomic-write leftovers under the diagnostics folder are disposable temporary files.
      policy('diagnostic-temporaries', before => removeOldFiles(observability, before, name => /^\.incidents\.jsonl(?:\.1)?\.\d+\.[a-f0-9-]{36}\.tmp$/i.test(name))),
      policy('metro-cache', async before => await directory(expo)
        ? removeOldFiles(join(expo, 'metro-cache'), before, () => true, 4) : 0),
      policy('crash-dumps', before => ports.crashDumps
        ? removeOldFiles(ports.crashDumps, before, name => name.endsWith('.dmp'), 1) : 0),
    ],
    clock: { now: ports.now ?? Date.now },
    scheduler: { setInterval: (callback, ms) => setInterval(callback, ms).unref(),
      clearInterval: handle => clearInterval(handle as NodeJS.Timeout) },
    reportError: ports.reportError,
  }, { scheduledDryRun: false }) };
}
