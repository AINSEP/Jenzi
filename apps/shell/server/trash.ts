import { lstat, mkdir, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolInputError } from '@jini-ai/core';
import type { AdminTrashItemDto, AdminTrashPageDto, AdminTrashPurgeReportDto, AdminTrashRestoreReportDto } from '@jini-ai/core/contracts/site/cms-trash';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { appIdPattern } from '../src/shared/contracts.ts';
import { designId, invalid } from './design/store.ts';
import type { createDesignTools } from './design/tools.ts';
import type { createProjects } from './projects.ts';
import { trashRecord, type TrashActor, type TrashRecord } from './trash-record.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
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

export function createTrash(dataDir: string, projects: ReturnType<typeof createProjects>, design: ReturnType<typeof createDesignTools>,
  clearProjectSecrets: (id: string) => Promise<void>) {
  async function profile() {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const path = await realpath(dataDir);
    const rel = relative(repo, path);
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) invalid('Trash must be outside the checkout.');
    return path;
  }
  async function gate<T>(signal: AbortSignal, run: (path: string) => Promise<T>) {
    const path = await profile();
    return withFileLock({ lockPath: join(path, '.jenzi-trash.lock'), async run() { signal.throwIfAborted(); return run(path); } });
  }
  async function moveApp(value: unknown, by: TrashActor, signal: AbortSignal) {
    const id = designId(value, 'app');
    return gate(signal, async path => {
      const from = join(path, id);
      if (!(await directory(from))) invalid('App not found.');
      return projects.withAppRemoval({ id, permanent: false }, async () => {
        const { name, platform } = await projects.summary(id);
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
      if (!dir.isDirectory() || !appIdPattern.test(dir.name)) continue;
      const from = join(holding, dir.name);
      const marker = join(from, leaf);
      if (!(await stat(marker))?.isFile()) continue;
      const { row, platform } = JSON.parse(await readFile(marker, 'utf8')) as { row: TrashRecord; platform: string };
      if (row.id !== dir.name || row.entityType !== 'App' || !appIdPattern.test(row.entityId)) continue;
      result.push({ item: dto(row, platform), async settle(purge, signal) {
        signal.throwIfAborted();
        if (purge) {
          await projects.withAppRemoval({ id: row.entityId, permanent: true }, async () => {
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
    for (const app of await projects.list()) {
      const children = await design.listTrash(app.id).catch((error: unknown) => {
        if (error instanceof ToolInputError && error.message === 'App not found.') return [];
        throw error;
      });
      for (const { row, boardId, subtitle } of children) {
        result.push({ item: dto(row, subtitle ? app.name + ' / ' + subtitle : app.name),
          settle: (purge, signal) => design.settleTrash(app.id, boardId, row, purge, signal) });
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
      return { entityType: String(entry.entityType), entityId: designId(entry.entityId, 'Trash item') };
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
    return [...new Set(value.map(id => designId(id, 'Trash item')))];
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
