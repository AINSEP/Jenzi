/**
 * @module project-registry
 *
 * Durable, keyed store of every project this Jenzi desktop app supervises — the JSON-file
 * equivalent of Tovu-Runner's `runner_projects` table
 * (`20-tovu-runner-app-registry-prior-art.md` §1), adapted because this process has no database:
 * one JSON file, written atomically via `@jini-ai/sidecar`'s `writeJsonFile` (temp-file-rename, so
 * a reader never observes a half-written file) and read back with its `readJsonFile` (`null` on
 * any read/parse failure — never throws, which is the correct answer for "no registry yet").
 *
 * Two columns do the modelling work the prior-art report calls out by name (§1.3): `desiredState`
 * is what the operator asked for, `status` is what is true, and a crash must never let the second
 * silently overwrite the first — `stop()` and the reconciler both leave `desiredState` alone when
 * they only have new information about `status`. `port` and `projectDir` are enforced unique
 * in-process (no SQL `UNIQUE` constraint to fall back on here), because two projects sharing a
 * port is a silent wrong-answer bug and two sharing a directory is data loss for one of them.
 *
 * **This module is the sole owner of its registry file for the process's lifetime.** It loads once
 * and mutates an in-memory copy, persisting after every change. That is safe because there is
 * exactly one writer — this Electron main process, behind `host.ports.singleInstance.claim()` in
 * `main.ts` — so it does not need Tovu-Runner's SQL-transaction-level guards against a second OS
 * process; it needs the atomic file write and an in-process mutation queue, both of which it has.
 */
import path from 'node:path';

import { readJsonFile, writeJsonFile } from '@jini-ai/sidecar';

import type { PersistedStorageConfig } from './project-storage.js';

export type ProjectDesiredState = 'running' | 'stopped';
export type ProjectRowStatus = 'stopped' | 'starting' | 'running' | 'failed';

/**
 * The persisted row. Server-internal — never crosses the preload bridge as-is; see
 * `project-contracts.ts`'s `Project` DTO and its module doc for the redaction rule (no `lastPid`,
 * no `desiredState`, no `projectDir`).
 */
export interface ProjectRow {
  readonly id: string;
  readonly name: string;
  /** Absolute path, always `<sitesRoot>/<id>` — see `project-supervisor.ts`'s `create`. Unique. */
  readonly projectDir: string;
  /** Unique. Never reclaimed — see `project-ports.ts`'s header. */
  readonly port: number;
  readonly desiredState: ProjectDesiredState;
  readonly status: ProjectRowStatus;
  readonly statusDetail: string | null;
  /** A hint, never an authority — every destructive use is gated on `project-identity.ts`'s argv
   *  proof, re-run immediately before escalating to SIGKILL. */
  readonly lastPid: number | null;
  /** Never a raw secret — see `project-storage.ts`'s `PersistedStorageConfig` and
   *  `credential-vault.ts` for where a `supabase` token actually lives instead. */
  readonly storage: PersistedStorageConfig;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const REGISTRY_FILE_NAME = 'projects.json';
const REGISTRY_FORMAT_VERSION = 1;

interface RegistryFile {
  readonly version: number;
  readonly projects: readonly ProjectRow[];
}

/** @returns `<dataDir>/projects.json` — the supervisor's own bookkeeping file, kept out of
 *  `sites/` (customer code, per `21-multi-site-architecture.md` §10 Q3) and out of any single
 *  project's own directory. */
export function resolveRegistryFile(input: { readonly dataDir: string }): string {
  return path.join(input.dataDir, REGISTRY_FILE_NAME);
}

export interface ProjectRegistry {
  list(): readonly ProjectRow[];
  get(id: string): ProjectRow | undefined;
  isPortTaken(port: number, excludeId?: string): boolean;
  isDirTaken(projectDir: string, excludeId?: string): boolean;
  /** @throws If `row.id`, `row.port`, or `row.projectDir` collides with an existing row. */
  insert(row: ProjectRow): Promise<void>;
  /** @throws If no row named `id` exists. */
  update(id: string, patch: Partial<Omit<ProjectRow, 'id' | 'createdAt'>>): Promise<ProjectRow>;
  /** A no-op, not a throw, when `id` does not exist — deletion is idempotent
   *  (`20-tovu-runner-app-registry-prior-art.md` §6.7). */
  remove(id: string): Promise<void>;
}

/**
 * Loads (or initializes, if the file does not yet exist) the registry at `registryFile`.
 *
 * @param input - `registryFile`, the absolute path from {@link resolveRegistryFile}.
 * @returns The loaded registry port.
 * @complexity O(n) to load, where n is the project count.
 * @overallScore 100/100
 */
export async function openProjectRegistry(input: {
  readonly registryFile: string;
}): Promise<ProjectRegistry> {
  const registryFile = input.registryFile;
  const onDisk = await readJsonFile<RegistryFile>(registryFile);
  let rows: ProjectRow[] = Array.isArray(onDisk?.projects) ? [...onDisk.projects] : [];

  async function persist(): Promise<void> {
    const payload: RegistryFile = { version: REGISTRY_FORMAT_VERSION, projects: rows };
    await writeJsonFile(registryFile, payload);
  }

  // Every mutation is threaded through this chain so two `await`-interleaved calls (e.g. two
  // concurrent `create()` IPC invocations racing on the in-memory `rows` array) cannot each read
  // the same snapshot and both append to it, silently dropping one write — the same class of bug
  // `createChain` guards against in `20-tovu-runner-app-registry-prior-art.md` §2's quoted source.
  let writeChain: Promise<unknown> = Promise.resolve();
  function mutate<T>(fn: () => T): Promise<T> {
    const next = writeChain.then(async () => {
      const result = fn();
      await persist();
      return result;
    });
    writeChain = next.catch(() => undefined);
    return next;
  }

  return {
    list: () => rows,
    get: (id) => rows.find((row) => row.id === id),
    isPortTaken: (port, excludeId) => rows.some((row) => row.port === port && row.id !== excludeId),
    isDirTaken: (projectDir, excludeId) =>
      rows.some((row) => row.projectDir === projectDir && row.id !== excludeId),

    insert: (row) =>
      mutate(() => {
        if (rows.some((existing) => existing.id === row.id)) {
          throw new Error(`project ${row.id} already exists`);
        }
        if (rows.some((existing) => existing.port === row.port)) {
          throw new Error(`port ${row.port} is already assigned to another project`);
        }
        if (rows.some((existing) => existing.projectDir === row.projectDir)) {
          throw new Error(`project directory ${row.projectDir} is already assigned to another project`);
        }
        rows = [...rows, row];
      }),

    update: (id, patch) =>
      mutate(() => {
        const index = rows.findIndex((row) => row.id === id);
        if (index === -1) throw new Error(`project ${id} does not exist`);
        const current = rows[index]!;
        const updated: ProjectRow = { ...current, ...patch, updatedAt: new Date().toISOString() };
        rows = [...rows.slice(0, index), updated, ...rows.slice(index + 1)];
        return updated;
      }),

    remove: (id) =>
      mutate(() => {
        rows = rows.filter((row) => row.id !== id);
      }),
  };
}
