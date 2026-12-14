import { lstat, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import type { CloudflarePlan } from '../receipt.ts';
import { refusePages, validAccount, validProject } from './cloudflare.ts';

export type PagesRecord = Pick<CloudflarePlan, 'accountId' | 'project' | 'digest' | 'revision' | 'planId' | 'projectId'>
  & { appId: string; deploymentId: string | null; pending: boolean };
const invalid = () => refusePages('Could not verify the saved Pages history. Check the project before publishing again.');
const identifier = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,150}$/.test(value);

/** One bounded, credential-free journal per app. Persist intent before a provider can mutate anything.
 * Reconciliation may settle the same request but never retries the provider operation. */
export function pagesHistory(directory: string, appId: string) {
  const filePath = join(directory, 'publish.json');
  async function read(): Promise<PagesRecord | undefined> {
    const stat = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') return invalid();
    });
    if (!stat) return;
    if (!stat.isFile() || stat.size > 4096) return invalid();
    try {
      const row: PagesRecord = JSON.parse(await readFile(filePath, 'utf8'));
      if (row.appId !== appId || !validAccount(row.accountId) || !validProject(row.project) || !identifier(row.planId)
        || !identifier(row.revision) || !/^[a-f0-9]{64}$/.test(row.digest) || typeof row.pending !== 'boolean'
        || row.projectId !== null && !identifier(row.projectId) || row.deploymentId !== null && !identifier(row.deploymentId)) return invalid();
      return row;
    } catch { return invalid(); }
  }
  return {
    read,
    lock: <T>(run: () => Promise<T>) => withFileLock({ lockPath: filePath + '.lock', run }),
    async restore(planId: string, prior?: PagesRecord) {
      // Called while holding this app's lock, only for a simulator-confirmed non-deployment.
      const row = await read();
      if (!row?.pending || row.planId !== planId) return invalid();
      if (prior) await writeJsonFileAtomicAsync({ filePath, data: prior }, { mode: 0o600 });
      else await unlink(filePath);
    },
    async write(data: PagesRecord) {
      if (data.appId !== appId) return invalid();
      await writeJsonFileAtomicAsync({ filePath, data }, { mode: 0o600 });
    },
  };
}
