import { lstat, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { SqliteOpener } from '@jini-ai/core/contracts/storage';
import { SqlOutboxAdapter } from '@jini-ai/db/events';
import { openSqliteFileKernel, type SqliteObservationOptions } from '@jini-ai/db/kernel/sqlite';
import { removePathBestEffort } from '@jini-ai/platform/fs';
import { migrateAppStore, outboxTables } from './migrations.ts';

const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const exists = (error: unknown) => (error as NodeJS.ErrnoException).code === 'EEXIST';

function storePath(profile: string, id: string) {
  if (!validId.test(id)) throw new Error('Invalid app ID.');
  const privateDir = join(profile, 'private');
  const stores = join(privateDir, 'app-backend');
  const app = join(stores, id);
  return { parents: [privateDir, stores, app], app, file: join(app, 'app.sqlite') };
}

async function checkPrivate(path: string, kind: 'file' | 'directory') {
  const info = await lstat(path);
  if ((kind === 'file' ? !info.isFile() || info.nlink !== 1 : !info.isDirectory()) ||
      (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
    throw new Error('The app backend requires private storage owned by the local user.');
  }
}

export async function appStoreExists(profile: string, id: string) {
  const { parents, file } = storePath(profile, id);
  try {
    for (const path of parents) await checkPrivate(path, 'directory');
    await checkPrivate(file, 'file');
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

// jini-first: glue — only a trashed Jenzi app's profile-owned backend is removed.
export async function removeAppStore(profile: string, id: string) {
  const { parents, app } = storePath(profile, id);
  try {
    for (const path of parents) await checkPrivate(path, 'directory');
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
  const { removed } = await removePathBestEffort({ path: app });
  if (!removed) throw new Error('Could not remove this app’s local data.');
}

/** Tovu's app-data placement: one owned kernel, migrate before serving, close on failed boot. */
export async function openAppStore({ profile, id, opener }: { profile: string; id: string; opener: SqliteOpener }, observation?: SqliteObservationOptions) {
  const { parents, file } = storePath(profile, id);
  for (const path of parents) {
    await mkdir(path, { mode: 0o700 }).catch(error => { if (!exists(error)) throw error; });
    await checkPrivate(path, 'directory');
  }
  await open(file, 'wx', 0o600).then(handle => handle.close(), error => { if (!exists(error)) throw error; });
  await checkPrivate(file, 'file');
  const kernel = openSqliteFileKernel<unknown>({ filePath: file, open: opener }, observation);
  try {
    await migrateAppStore(kernel);
    // Same claim lease as Tovu's SQLite outbox binding.
    const outbox = new SqlOutboxAdapter({ kernel, tables: outboxTables, claimLeaseMs: 30 * 60_000 });
    return { kernel, outbox, close: () => kernel.close() };
  } catch (error) {
    await kernel.close();
    throw error;
  }
}
