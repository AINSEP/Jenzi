import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { SQLInputValue } from 'node:sqlite';
import type { NativeSqliteObservability, SqliteClient } from '@jini-ai/core/contracts/storage';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';
import type { PluginActivationRecord, PluginActivationRepoPort } from '@jini-ai/plugins/host';
import { pluginActivationRepoFor, type PluginActivationDatabase } from '@jini-ai/plugins/host/sql';
import { writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { withFileLock } from '@jini-ai/platform/fs/file-lock';
import { z } from 'zod';
import { PluginError } from './errors.ts';
import { readPluginFolder } from './folder.ts';
import { MANIFEST_FILENAME, parseManifest, pluginIdSchema, validatePackage } from './manifest.ts';
import type { PluginRegistry } from './ports.ts';

const workspaceId = 'jenzi';
// Load like Jini's SQLite contract tests so older Vite does not strip the experimental node: prefix.
const { DatabaseSync, backup } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const legacyState = z.object({ version: z.literal(1), plugins: z.record(pluginIdSchema,
  z.object({ enabled: z.boolean(), installedAt: z.iso.datetime() })) });

/** Match Tovu's activation schema on the Node SQLite connection Jenzi already uses. */
function openActivationDb(path: string, observability?: NativeSqliteObservability) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS plugin_activations (
        workspace_id TEXT NOT NULL, plugin_id TEXT NOT NULL, version TEXT NOT NULL, enabled INTEGER NOT NULL,
        updated_at TEXT NOT NULL, quarantined_at TEXT, quarantine_reason TEXT, quarantine_failure_count INTEGER,
        PRIMARY KEY (workspace_id, plugin_id)
      );`);
  } catch (error) { db.close(); throw error; }
  const source: SqliteClient = {
    name: path, memory: false,
    get inTransaction() { return db.isTransaction; },
    exec: sql => db.exec(sql), pragma: sql => db.exec('PRAGMA ' + sql),
    close: () => db.close(), backup: file => backup(db, file),
    prepare(sql) {
      const stmt = db.prepare(sql);
      // The Jini kernel binds an array. Node's driver takes the values as separate arguments.
      const bind = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as SQLInputValue[];
      return { reader: stmt.columns().length > 0, all: (...params) => stmt.all(...bind(params)),
        run: (...params) => stmt.run(...bind(params)), iterate: (...params) => stmt.iterate(...bind(params)) };
    },
  };
  const kernel = sqliteKernel<PluginActivationDatabase>({ source }, { observability, tables: ['plugin_activations'] });
  return { kernel, close: () => db.close() };
}

/** Preserve profiles from the folder/JSON build. Stop consulting the original file after import. */
async function importLegacy(root: string, repo: PluginActivationRepoPort, transaction: (work: () => Promise<void>) => Promise<void>) {
  const path = join(root, 'registry.json');
  const raw = await readFile(path, 'utf8').catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  });
  if (raw === undefined) return;
  const { plugins } = legacyState.parse(JSON.parse(raw));
  await transaction(async () => {
    for (const [pluginId, { enabled, installedAt }] of Object.entries(plugins)) {
      if (await repo.getActivation({ workspaceId, pluginId })) continue;
      const { version } = parseManifest(await readFile(join(root, pluginId, MANIFEST_FILENAME), 'utf8'));
      await repo.save({ workspaceId, pluginId, version, enabled, updatedAt: installedAt });
    }
  });
  await rename(path, join(root, 'registry.json.migrated'));
}

/** Bind Jini activation rows to Jenzi's HTML-only package format. No site plugin code is loaded. */
export async function createSqlitePluginRegistry({ dataDir, observability, now = () => new Date(), reportError = error => console.error(error) }:
  { dataDir: string; observability?: NativeSqliteObservability; now?: () => Date; reportError?: (error: unknown) => void }): Promise<PluginRegistry & { close(): void }> {
  const root = resolve(dataDir, 'plugins');
  await mkdir(root, { recursive: true });
  const mutate = <T>(run: () => Promise<T>) => withFileLock({ lockPath: join(root, '.registry.lock'), run });
  const { kernel, close } = openActivationDb(join(root, 'activations.sqlite'), observability);
  const repo = pluginActivationRepoFor({ kernel, tables: { activations: 'plugin_activations' } });
  // A damaged file from the old build must not stop Jenzi. The import is one transaction, so nothing is
  // half-added, and the file stays for the next start.
  await mutate(() => importLegacy(root, repo, work => kernel.transaction(work))).catch(reportError);

  const pluginDir = (id: string) => {
    if (!pluginIdSchema.safeParse(id).success) throw new PluginError('not-found', `No plugin '${id}'.`);
    return join(root, id);
  };
  const activation = (id: string) => repo.getActivation({ workspaceId, pluginId: id });
  async function need(id: string) {
    const row = await activation(id);
    if (!row) throw new PluginError('not-found', `No plugin '${id}'.`);
    return row;
  }
  async function load(row: PluginActivationRecord) {
    const path = join(pluginDir(row.pluginId), MANIFEST_FILENAME);
    const [raw, info] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
    return { ...parseManifest(raw), enabled: row.enabled, installedAt: info.mtime.toISOString() };
  }

  return {
    close,
    installedRoot: pluginDir,
    async list() {
      const rows = (await repo.listAll()).filter(row => row.workspaceId === workspaceId);
      return Promise.all(rows.sort((a, b) => a.pluginId.localeCompare(b.pluginId)).map(load));
    },
    async get(id) { const row = await activation(id); return row ? load(row) : undefined; },
    async install(pkg) {
      const { manifest, files } = validatePackage(pkg);
      return mutate(async () => {
        if (await activation(manifest.id)) throw new PluginError('conflict', `A plugin with id '${manifest.id}' is already installed.`);
        const dir = pluginDir(manifest.id);
        await rm(dir, { recursive: true, force: true });
        for (const [path, content] of Object.entries({ ...files, [MANIFEST_FILENAME]: pkg.manifestRaw })) {
          await writeFileAtomicAsync({ filePath: join(dir, path), content }, { createParent: true });
        }
        const row = { workspaceId, pluginId: manifest.id, version: manifest.version, enabled: true, updatedAt: now().toISOString() };
        const installed = await load(row);
        await repo.save(row);
        return installed;
      });
    },
    async setEnabled(id, enabled) {
      return mutate(async () => {
        const current = await need(id);
        const installed = await load(current);
        await repo.save({ workspaceId, pluginId: id, version: installed.version, enabled, updatedAt: now().toISOString() });
        return { ...installed, enabled };
      });
    },
    async remove(id) {
      await mutate(async () => {
        await need(id);
        await repo.deleteActivation({ workspaceId, pluginId: id });
        await rm(pluginDir(id), { recursive: true, force: true });
      });
    },
    async readFile(id, path) {
      if (!await activation(id)) return undefined;
      const { files } = await readPluginFolder(pluginDir(id));
      return Object.hasOwn(files, path) ? files[path] : undefined;
    },
  };
}
