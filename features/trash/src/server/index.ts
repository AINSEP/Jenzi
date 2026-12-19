import { lstat, mkdir, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import type { AdminTrashItemDto, AdminTrashPageDto, AdminTrashPurgeReportDto, AdminTrashRestoreReportDto } from '@jini-ai/core/contracts/site/cms-trash';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { trashRecord, type TrashActor, type TrashRecord } from './record.ts';

export { trashRecord } from './record.ts';

function invalid(message: string): never { throw new ToolInputError({ message }); }
const leaf = '.jenzi-trash.json';
async function stat(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
}
async function directory(path: string) {
  const info = await stat(path);
  if (info && !info.isDirectory()) invalid('Jenzi Trash must use directories inside its profile.');
  return !!info;
}
function dto(row: TrashRecord, subtitle: string | null): AdminTrashItemDto {
  return { ...row, subtitle, purgeAfter: '', daysRemaining: 0, actorPrincipalId: row.by, actorPluginId: null,
    actorUsername: row.by === 'agent' ? 'Jenzi assistant' : 'Local operator' };
}
type Entry = { item: AdminTrashItemDto; settle: (purge: boolean, signal: AbortSignal) => Promise<boolean> };

type Removal = <T>(input: { id: string; permanent: boolean }, apply: () => Promise<T>) => Promise<T>;
type DesignTrash = { row: TrashRecord; subtitle?: string; settle: (purge: boolean, signal: AbortSignal) => Promise<boolean> };

export function createTrash(dataDir: string, { checkout, isId, listApps, readApp, withAppRemoval, listDesignTrash, clearProjectSecrets }: {
  checkout: string; isId: (value: unknown) => value is string;
  listApps: () => Promise<readonly { id: string; name: string }[]>;
  readApp: (id: string) => Promise<{ name: string; platform: string }>;
  withAppRemoval: Removal; listDesignTrash: (id: string) => Promise<DesignTrash[]>;
  clearProjectSecrets: (id: string) => Promise<void>;
}) {
  const requireId = (value: unknown, label: string) => isId(value) ? value : invalid('Invalid ' + label + ' ID.');
  async function profile() {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const path = await realpath(dataDir);
    if (pathContains({ root: resolve(checkout), target: path }, { separator: sep, caseSensitive: process.platform !== 'win32' })) {
      invalid('Trash must be outside the checkout.');
    }
    return path;
  }
  async function gate<T>(signal: AbortSignal, run: (path: string) => Promise<T>) {
    const path = await profile();
    return withFileLock({ lockPath: join(path, '.jenzi-trash.lock'), async run() { signal.throwIfAborted(); return run(path); } });
  }
  async function moveApp(value: unknown, by: TrashActor, signal: AbortSignal) {
    const id = requireId(value, 'app');
    return gate(signal, async path => {
      const from = join(path, id);
      if (!(await directory(from))) invalid('App not found.');
      return withAppRemoval({ id, permanent: false }, async () => {
        const { name, platform } = await readApp(id);
        const row = trashRecord('App', id, name, by);
        const holding = join(path, '.trash-apps');
        if (!(await directory(holding))) await mkdir(holding, { mode: 0o700 });
        const filePath = join(from, leaf);
        if ((await stat(filePath))?.isSymbolicLink()) invalid('Invalid app Trash metadata.');
        await writeJsonFileAtomicAsync({ filePath, data: { row, platform } });
        signal.throwIfAborted();
        await rename(from, join(holding, row.id));
        return {};
      });
    });
  }
  async function entries(path: string) {
    const holding = join(path, '.trash-apps');
    const stored = await directory(holding) ? await readdir(holding, { withFileTypes: true }) : [];
    const result: Entry[] = [];
    for (const dir of stored) {
      if (!dir.isDirectory() || !isId(dir.name)) continue;
      const from = join(holding, dir.name);
      const marker = join(from, leaf);
      if (!(await stat(marker))?.isFile()) continue;
      const { row, platform } = JSON.parse(await readFile(marker, 'utf8')) as { row: TrashRecord; platform: string };
      if (row.id !== dir.name || row.entityType !== 'App' || !isId(row.entityId)) continue;
      result.push({ item: dto(row, platform), async settle(purge, signal) {
        signal.throwIfAborted();
        if (purge) {
          await withAppRemoval({ id: row.entityId, permanent: true }, async () => {
            await clearProjectSecrets(row.entityId);
            await rm(from, { recursive: true, force: true });
          });
        } else {
          const to = join(path, row.entityId);
          if (await stat(to)) return false;
          await rename(from, to);
        }
        return true;
      } });
    }
    for (const app of await listApps()) {
      const children = await listDesignTrash(app.id).catch((error: unknown) => {
        if (error instanceof ToolInputError && error.message === 'App not found.') return [];
        throw error;
      });
      for (const { row, subtitle, settle } of children) {
        result.push({ item: dto(row, subtitle ? app.name + ' / ' + subtitle : app.name), settle });
      }
    }
    return result.sort((a, b) => b.item.trashedAt.localeCompare(a.item.trashedAt) || b.item.id.localeCompare(a.item.id));
  }
  async function list(cursor: unknown, signal: AbortSignal): Promise<AdminTrashPageDto> {
    return gate(signal, async path => {
      const start = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isSafeInteger(start) || start < 0) invalid('Invalid Trash page.');
      const rows = await entries(path);
      const items = rows.slice(start, start + 100).map(({ item }) => item);
      return { items, nextCursor: rows.length > start + 100 ? String(start + 100) : null, retentionDays: 0 };
    });
  }
  async function restore(value: unknown, signal: AbortSignal): Promise<AdminTrashRestoreReportDto> {
    if (!Array.isArray(value) || !value.length || value.length > 500) return invalid('Choose items to restore.');
    const targets = value.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || !('entityType' in entry) || !('entityId' in entry) ||
        !['App', 'Design board', 'Screen'].includes(String(entry.entityType))) return invalid('Invalid Trash item.');
      return { entityType: String(entry.entityType), entityId: requireId(entry.entityId, 'Trash item') };
    });
    return gate(signal, async path => {
      const available = await entries(path);
      const results: AdminTrashRestoreReportDto['results'][number][] = [];
      for (const target of targets) {
        const index = available.findIndex(({ item }) => item.entityType === target.entityType && item.entityId === target.entityId);
        const row = index < 0 ? undefined : available.splice(index, 1)[0];
        results.push({ ...target, outcome: !row ? 'not-found' : await row.settle(false, signal) ? 'restored' : 'version-changed' });
      }
      return { restored: results.filter(row => row.outcome === 'restored').length, results };
    });
  }
  function ids(value: unknown) {
    if (!Array.isArray(value) || !value.length || value.length > 500) return invalid('Choose items to delete permanently.');
    return [...new Set(value.map(id => requireId(id, 'Trash item')))];
  }
  async function describe(value: unknown, signal: AbortSignal) {
    const target = ids(value);
    return gate(signal, async path => {
      const available = await entries(path);
      return target.map(id => ({ label: 'Trash item', value: available.find(row => row.item.id === id)?.item.title ?? id }));
    });
  }
  async function purge(value: unknown, signal: AbortSignal): Promise<AdminTrashPurgeReportDto> {
    const target = ids(value);
    return gate(signal, async path => {
      const available = await entries(path);
      const results: AdminTrashPurgeReportDto['results'][number][] = [];
      for (const id of target) {
        const row = available.find(row => row.item.id === id);
        results.push({ id, outcome: !row ? 'already-gone' : await row.settle(true, signal) ? 'purged' : 'version-changed' });
      }
      return { purged: results.filter(row => row.outcome === 'purged').length, results };
    });
  }
  return { moveApp, list, restore, purge, ids, describe };
}
