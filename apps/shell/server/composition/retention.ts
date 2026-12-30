// jini-first: glue — Jenzi's saved setting and disposable stores for Jini's automatic cleanup policies.
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { lstat, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createNodeAtomicFilesystem, writeJsonFileAtomic } from '@jini-ai/platform/fs';
import { createNonCriticalRetentionPolicies, createRetentionRunner, NON_CRITICAL_RETENTION_DEFAULT_DAYS,
  validateNonCriticalRetentionDays, type NonCriticalRetentionStore } from '@jini-ai/platform/retention';
import type { StorageRetention } from '../../src/shared/contracts.ts';
import { BadRequest } from '../bad-request.ts';

const defaults = { enabled: true, days: NON_CRITICAL_RETENTION_DEFAULT_DAYS };
const fs = createNodeAtomicFilesystem({});

function valid(value: unknown): value is StorageRetention {
  const setting = value as Partial<StorageRetention> | null | undefined;
  if (typeof setting?.enabled !== 'boolean' || typeof setting.days !== 'number') return false;
  try { validateNonCriticalRetentionDays(setting.days); }
  catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
  return true;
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

/** Removes eligible regular files last written before the cutoff. Links are never followed. */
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

function store(prune: (before: number) => Promise<number>): NonCriticalRetentionStore {
  return {
    async measure() { return { bytes: null }; },
    async pruneOlderThan({ cutoff }) { return { removed: await prune(cutoff), freedBytes: null }; },
  };
}

type RetentionPorts = {
  pruneTrace: (before: number) => Promise<number>;
  reportError: (error: Error) => void;
  crashDumps?: string;
  now?: () => number;
};

export function bindStorageRetention(dataDir: string, ports: RetentionPorts) {
  const filePath = join(dataDir, 'storage-retention.json');
  const get = () => readSettings(filePath);
  const set = (input: unknown) => {
    if (!valid(input)) throw new BadRequest('Choose a retention period from 1 to 36500 days.');
    const next = { enabled: input.enabled, days: input.days };
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeJsonFileAtomic({ filePath, data: next, fs }, { mode: 0o600, refuseSymlink: true });
    return next;
  };
  const expo = join(dataDir, 'expo');
  const runner = createRetentionRunner({
    policies: createNonCriticalRetentionPolicies({ readSettings: get, stores: {
      // Whole log files only: one is removed once nothing has been written to it since the cutoff.
      logs: store(before => removeOldFiles(join(dataDir, 'observability'), before, name => /^incidents\.jsonl(\.\d+)?$/.test(name))),
      traces: store(ports.pruneTrace),
      caches: store(async before => await directory(expo)
        ? removeOldFiles(join(expo, 'metro-cache'), before, () => true, 4) : 0),
      crashDumps: store(async before => ports.crashDumps
        ? removeOldFiles(ports.crashDumps, before, name => name.endsWith('.dmp'), 1) : 0),
    } }),
    clock: { now: ports.now ?? Date.now },
    scheduler: { setInterval: (callback, ms) => setInterval(callback, ms).unref(),
      clearInterval: handle => clearInterval(handle as NodeJS.Timeout) },
    reportError: ports.reportError,
  }, { scheduledDryRun: false });
  /** One pass now, then daily. A desktop session often ends before the first daily pass. */
  function start() {
    runner.start();
    void runner.runOnce({ dryRun: false }).catch(ports.reportError);
  }
  return { get, set, runner, start };
}
