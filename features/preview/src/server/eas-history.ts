import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import type { BuildTarget } from '../expo-readiness.ts';

export class EasBuildInputError extends Error {}
export type EasBuildStarted = { buildId: string; url: string; startedAt: string } & BuildTarget;
type Saved = { projectId?: string; last?: EasBuildStarted; confirmedStarts?: number; pending?: string };

const month = (timestamp: string) => timestamp.slice(0, 7);
// Older profiles only retain the most recent receipt for each app.
const used = (saved: Saved | undefined, current: string) =>
  saved?.last && month(saved.last.startedAt) === current ? saved.confirmedStarts ?? 1 : 0;

/** Track confirmed starts locally without retaining credentials or accumulating every build receipt. */
export function easHistory(dataDir: string) {
  const file = join(dataDir, 'expo', 'eas-builds.json');
  async function read(): Promise<Record<string, Saved>> {
    try {
      const rows = JSON.parse(await readFile(file, 'utf8'));
      if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new Error();
      for (const row of Object.values(rows) as Saved[]) {
        if (!row || typeof row !== 'object' || Array.isArray(row) ||
            row.pending !== undefined && (typeof row.pending !== 'string' || !row.pending) ||
            row.last !== undefined && (!row.last || typeof row.last.buildId !== 'string' || !row.last.buildId ||
              typeof row.last.startedAt !== 'string' || !/^https:\/\/expo\.dev\//.test(row.last.url)) ||
            row.confirmedStarts !== undefined && (!Number.isSafeInteger(row.confirmedStarts) || row.confirmedStarts < 1)) throw new Error();
      }
      return rows;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new EasBuildInputError('Jenzi could not read Expo build history. Check expo.dev before starting another build.');
    }
  }

  /** Two different apps can submit at once. Serialize only the shared file update. */
  const save = (id: string, change: Saved) => withFileLock({ lockPath: file + '.lock', async run() {
    const all = await read();
    const previous = all[id];
    const next = { ...previous, ...change };
    if (change.last) {
      next.confirmedStarts = used(previous, month(change.last.startedAt)) + 1;
      delete next.pending;
    }
    await writeJsonFileAtomicAsync({ filePath: file, data: { ...all, [id]: next } }, { mode: 0o600 });
  } }, { createParent: true });

  async function review(id?: string) {
    const all = await read();
    const current = month(new Date().toISOString());
    const pending = id && all[id]?.pending;
    return { used: Object.values(all).reduce((total, saved) => total + used(saved, current), 0),
      ...(pending ? { pending } : {}) };
  }

  /** Refuse overlapping launches from any window or process using this app's profile. */
  async function exclusive(id: string, run: () => Promise<EasBuildStarted>) {
    const lockPath = file + '.' + createHash('sha256').update(id).digest('hex') + '.lock';
    try {
      return await withFileLock({ lockPath, run }, { createParent: true, timeoutMs: 0, staleMs: Infinity });
    } catch (error) {
      if (error instanceof Error && error.name === 'FileLockTimeoutError') {
        throw new EasBuildInputError('An Expo build is already starting for this app. Check its status before trying again.');
      }
      throw error;
    }
  }
  return { read, save, usage: async () => (await review()).used, review, exclusive };
}
