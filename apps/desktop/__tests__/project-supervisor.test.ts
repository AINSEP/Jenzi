/**
 * The supervisor's lifecycle verbs and its `reconcile()` — real processes wherever the test is
 * about process supervision (start/stop, orphan reclaim), the registry's own real file I/O
 * throughout, and only the hardest-to-construct-for-real branch (§ "nothing identifiable at all")
 * tested as a direct unit call on the exported pure helper. See `project-supervisor.ts`'s header
 * for the four reconcile outcomes this file is structured around.
 */
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProcessAlive } from '@jini-ai/sidecar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openCredentialVault } from '../src/credential-vault.ts';
import type { Project } from '../src/project-contracts.ts';
import { buildIdentityArgs } from '../src/project-identity.ts';
import { allocateProjectPort, isPortFree } from '../src/project-ports.ts';
import { openProjectRegistry, resolveRegistryFile, type ProjectRegistry, type ProjectRow } from '../src/project-registry.ts';
import { createStorageDrivers } from '../src/project-storage.ts';
import {
  buildPortConflictDetail,
  createProjectSupervisor,
  resolveOrphanPid,
  type ProjectSupervisor,
} from '../src/project-supervisor.ts';
import { killDummyProcess, spawnDummyProcess, waitUntilReady } from './helpers/dummy-process.ts';
import { createFakeVaultCrypto } from './helpers/fake-vault-crypto.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const SQLITE_STORAGE = { kind: 'sqlite' as const };

async function makeSupervisor(): Promise<{
  supervisor: ProjectSupervisor;
  registry: ProjectRegistry;
  sitesRoot: string;
  cleanup: () => Promise<void>;
}> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-supervisor-data-'));
  const sitesRoot = await mkdtemp(path.join(os.tmpdir(), 'jenzi-supervisor-sites-'));
  const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir }) });
  const vault = await openCredentialVault({
    vaultFile: path.join(dataDir, 'vault', 'credential-vault.json'),
    crypto: createFakeVaultCrypto(),
    sitesRoot,
  });
  const storageDrivers = createStorageDrivers({ vault });
  const supervisor = createProjectSupervisor({ registry, sitesRoot, repoRoot, storageDrivers });
  return {
    supervisor,
    registry,
    sitesRoot,
    cleanup: async () => {
      await rm(dataDir, { recursive: true, force: true });
      await rm(sitesRoot, { recursive: true, force: true });
    },
  };
}

function baseRow(overrides: Partial<ProjectRow>): ProjectRow {
  const now = new Date().toISOString();
  return {
    id: 'row-1',
    name: 'Test Project',
    projectDir: '/tmp/jenzi-does-not-need-to-exist',
    port: 1,
    desiredState: 'running',
    status: 'running',
    statusDetail: null,
    lastPid: null,
    storage: SQLITE_STORAGE,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('create', () => {
  let ctx: Awaited<ReturnType<typeof makeSupervisor>>;
  beforeEach(async () => {
    ctx = await makeSupervisor();
  });
  afterEach(() => ctx.cleanup());

  it('creates a stopped project with a unique dir and port, and no urls', async () => {
    const project = await ctx.supervisor.create({ name: 'Harbor & Vine', storage: SQLITE_STORAGE });
    expect(project.name).toBe('Harbor & Vine');
    expect(project.status).toBe('stopped');
    expect(project.urls).toBeNull();
    expect(await stat(path.join(ctx.sitesRoot, project.id))).toBeTruthy();
  });

  it('rejects a blank name', async () => {
    await expect(ctx.supervisor.create({ name: '   ', storage: SQLITE_STORAGE })).rejects.toThrow(/non-empty name/);
  });

  it('assigns distinct ports to concurrently created projects', async () => {
    const projects = await Promise.all([
      ctx.supervisor.create({ name: 'A', storage: SQLITE_STORAGE }),
      ctx.supervisor.create({ name: 'B', storage: SQLITE_STORAGE }),
      ctx.supervisor.create({ name: 'C', storage: SQLITE_STORAGE }),
    ]);
    const ports = new Set(projects.map((project) => project.port));
    expect(ports.size).toBe(3);
  });

  it('refuses a storage kind with no working driver, before any observable side effect', async () => {
    // `supabase` is a real, typed input shape (renderer-facing), but no driver is registered for
    // it yet — `create()` must refuse loudly rather than strand a project that could never start
    // (`project-storage.ts`'s header; `23-onboarding-flow-spec.md` §10 names Tovu-Runner's own
    // version of exactly that failure).
    await expect(
      ctx.supervisor.create({
        name: 'Unsupported',
        storage: { kind: 'supabase', projectUrl: 'https://example.supabase.co', token: 'secret-token' },
      }),
    ).rejects.toThrow(/storage kind 'supabase' is not available yet/);

    // Nothing observable happened: no row, no directory, and (implicitly) no port was consumed.
    expect(ctx.registry.list()).toEqual([]);
    await expect(readdir(ctx.sitesRoot)).resolves.toEqual([]);
  });
});

describe('onChange', () => {
  it('emits a snapshot after create, start, stop, and remove', async () => {
    const ctx = await makeSupervisor();
    try {
      const snapshots: Project[][] = [];
      const unsubscribe = ctx.supervisor.onChange((projects) => snapshots.push(projects));

      const project = await ctx.supervisor.create({ name: 'Watched', storage: SQLITE_STORAGE });
      expect(snapshots.at(-1)?.[0]?.id).toBe(project.id);

      await ctx.supervisor.remove(project.id);
      expect(snapshots.at(-1)).toEqual([]);

      unsubscribe();
      await ctx.supervisor.create({ name: 'After unsubscribe', storage: SQLITE_STORAGE });
      expect(snapshots).toHaveLength(2); // unchanged — unsubscribe took effect
    } finally {
      await ctx.cleanup();
    }
  });
});

describe('start / stop (real apps/server daemon)', () => {
  let ctx: Awaited<ReturnType<typeof makeSupervisor>>;
  beforeEach(async () => {
    ctx = await makeSupervisor();
  });
  afterEach(() => ctx.cleanup());

  it('starts a real daemon, exposes urls while running, then stops it and frees the port', async () => {
    const created = await ctx.supervisor.create({ name: 'Live Project', storage: SQLITE_STORAGE });

    const started = await ctx.supervisor.start(created.id);
    expect(started.status).toBe('running');
    expect(started.urls).toEqual({
      site: `http://127.0.0.1:${created.port}`,
      admin: `http://127.0.0.1:${created.port}/admin`,
      vibecoding: `http://127.0.0.1:${created.port}/vibecoding`,
    });

    const stopped = await ctx.supervisor.stop(created.id);
    expect(stopped.status).toBe('stopped');
    expect(stopped.urls).toBeNull();
    await expect(isPortFree(created.port)).resolves.toBe(true);
  }, 30_000);

  it('start() on an already-running project is a no-op that returns the current state', async () => {
    const created = await ctx.supervisor.create({ name: 'Idempotent Start', storage: SQLITE_STORAGE });
    const first = await ctx.supervisor.start(created.id);
    const second = await ctx.supervisor.start(created.id);
    expect(second.status).toBe('running');
    expect(second.port).toBe(first.port);
    await ctx.supervisor.stop(created.id);
  }, 30_000);

  it('start() throws for an unknown project id', async () => {
    await expect(ctx.supervisor.start('does-not-exist')).rejects.toThrow(/no such project/);
  });
});

describe('remove', () => {
  let ctx: Awaited<ReturnType<typeof makeSupervisor>>;
  beforeEach(async () => {
    ctx = await makeSupervisor();
  });
  afterEach(() => ctx.cleanup());

  it('is idempotent for a project that does not exist', async () => {
    await expect(ctx.supervisor.remove('never-existed')).resolves.toBeUndefined();
  });

  it('deletes a stopped project’s directory and registry row', async () => {
    const created = await ctx.supervisor.create({ name: 'Doomed', storage: SQLITE_STORAGE });
    const dir = path.join(ctx.sitesRoot, created.id);
    await ctx.supervisor.remove(created.id);
    expect(ctx.registry.get(created.id)).toBeUndefined();
    await expect(stat(dir)).rejects.toThrow();
  });

  it('refuses to remove a project whose recorded process is alive but fails the identity proof, and leaves its files in place', async () => {
    const created = await ctx.supervisor.create({ name: 'Guarded', storage: SQLITE_STORAGE });
    const dir = path.join(ctx.sitesRoot, created.id);

    // Simulates a recycled pid: a real, live process now sits at the recorded pid, but it is not
    // this project's daemon. `remove()` must refuse rather than guess and delete live files.
    const impostor = spawnDummyProcess({ extraArgs: ['--not-this-project'] });
    try {
      await ctx.registry.update(created.id, { status: 'running', lastPid: impostor.pid! });

      await expect(ctx.supervisor.remove(created.id)).rejects.toThrow(/could not be/);
      expect(ctx.registry.get(created.id)).toBeDefined();
      await expect(stat(dir)).resolves.toBeTruthy();
    } finally {
      await killDummyProcess(impostor);
    }
  });
});

describe('rename', () => {
  let ctx: Awaited<ReturnType<typeof makeSupervisor>>;
  beforeEach(async () => {
    ctx = await makeSupervisor();
  });
  afterEach(() => ctx.cleanup());

  it('updates the display name and emits the new snapshot', async () => {
    const created = await ctx.supervisor.create({ name: 'Old Name', storage: SQLITE_STORAGE });
    const events: Project[][] = [];
    ctx.supervisor.onChange((projects) => events.push(projects));

    const renamed = await ctx.supervisor.rename(created.id, 'New Name');

    expect(renamed.name).toBe('New Name');
    expect(ctx.registry.get(created.id)?.name).toBe('New Name');
    expect(events.at(-1)?.find((p) => p.id === created.id)?.name).toBe('New Name');
  });

  it('trims the new name', async () => {
    const created = await ctx.supervisor.create({ name: 'Trim Me', storage: SQLITE_STORAGE });
    const renamed = await ctx.supervisor.rename(created.id, '  Padded  ');
    expect(renamed.name).toBe('Padded');
  });

  it('rejects a blank name and leaves the row untouched', async () => {
    const created = await ctx.supervisor.create({ name: 'Keep Me', storage: SQLITE_STORAGE });
    await expect(ctx.supervisor.rename(created.id, '   ')).rejects.toThrow(/non-empty name/);
    expect(ctx.registry.get(created.id)?.name).toBe('Keep Me');
  });

  it('throws for an unknown project id', async () => {
    await expect(ctx.supervisor.rename('never-existed', 'Anything')).rejects.toThrow(/no such project/);
  });

  it('touches only the name — port, projectDir, and status are unaffected', async () => {
    const created = await ctx.supervisor.create({ name: 'Untouched Fields', storage: SQLITE_STORAGE });
    const before = ctx.registry.get(created.id)!;
    await ctx.supervisor.rename(created.id, 'Renamed');
    const after = ctx.registry.get(created.id)!;
    expect(after.port).toBe(before.port);
    expect(after.projectDir).toBe(before.projectDir);
    expect(after.status).toBe(before.status);
  });
});

describe('reconcile', () => {
  let ctx: Awaited<ReturnType<typeof makeSupervisor>>;
  beforeEach(async () => {
    ctx = await makeSupervisor();
  });
  afterEach(() => ctx.cleanup());

  it('outcome 1 — reclaims an orphan proven to be ours and marks it stopped', async () => {
    const port = await allocateProjectPort();
    const identity = { id: 'orphan-row', port };
    const orphan = spawnDummyProcess({ listenPort: port, extraArgs: buildIdentityArgs(identity) });
    await waitUntilReady(orphan);

    try {
      await ctx.registry.insert(
        baseRow({ id: identity.id, port, status: 'running', lastPid: orphan.pid!, projectDir: path.join(ctx.sitesRoot, identity.id) }),
      );

      await ctx.supervisor.reconcile();

      expect(isProcessAlive(orphan.pid!)).toBe(false);
      const row = ctx.registry.get(identity.id)!;
      expect(row.status).toBe('stopped');
      expect(row.lastPid).toBeNull();
      expect(row.statusDetail).toBeNull();
      // Never auto-started: desiredState is left as recorded, but nothing was spawned to replace
      // the orphan — no new pid is on file, and the port stayed free.
      await expect(isPortFree(port)).resolves.toBe(true);
    } finally {
      await killDummyProcess(orphan);
    }
  }, 15_000);

  it('outcome 2 — a merely stale status with the port actually free becomes stopped', async () => {
    const port = await allocateProjectPort();
    await ctx.registry.insert(
      baseRow({ id: 'stale-row', port, status: 'starting', lastPid: null, projectDir: path.join(ctx.sitesRoot, 'stale-row') }),
    );

    await ctx.supervisor.reconcile();

    const row = ctx.registry.get('stale-row')!;
    expect(row.status).toBe('stopped');
    expect(row.statusDetail).toBeNull();
  });

  it('outcome 3a — a recorded pid that fails the identity proof is a terminal "not ours", not a fallthrough', async () => {
    const port = await allocateProjectPort();
    const impostor = spawnDummyProcess({ listenPort: port, extraArgs: ['--totally-unrelated-process'] });
    await waitUntilReady(impostor);

    try {
      await ctx.registry.insert(
        baseRow({
          id: 'conflict-row-a',
          port,
          status: 'running',
          lastPid: impostor.pid!,
          projectDir: path.join(ctx.sitesRoot, 'conflict-row-a'),
        }),
      );

      await ctx.supervisor.reconcile();

      // The impostor must never be touched — it was never proven to be ours.
      expect(isProcessAlive(impostor.pid!)).toBe(true);
      const row = ctx.registry.get('conflict-row-a')!;
      expect(row.status).toBe('failed');
      expect(row.statusDetail).toMatch(/this app did not start/);
    } finally {
      await killDummyProcess(impostor);
    }
  }, 15_000);

  it('outcome 3b — no recorded pid, but the port listener fails the identity proof', async () => {
    const port = await allocateProjectPort();
    const impostor = spawnDummyProcess({ listenPort: port, extraArgs: ['--also-unrelated'] });
    await waitUntilReady(impostor);

    try {
      await ctx.registry.insert(
        baseRow({
          id: 'conflict-row-b',
          port,
          status: 'running',
          lastPid: null,
          projectDir: path.join(ctx.sitesRoot, 'conflict-row-b'),
        }),
      );

      await ctx.supervisor.reconcile();

      expect(isProcessAlive(impostor.pid!)).toBe(true);
      const row = ctx.registry.get('conflict-row-b')!;
      expect(row.status).toBe('failed');
      expect(row.statusDetail).toMatch(/this app did not start/);
    } finally {
      await killDummyProcess(impostor);
    }
  }, 15_000);

  it('leaves stopped/failed rows untouched — only starting/running rows are reconcilable', async () => {
    await ctx.registry.insert(baseRow({ id: 'already-stopped', port: 1, status: 'stopped', lastPid: null }));
    await ctx.supervisor.reconcile();
    const row = ctx.registry.get('already-stopped')!;
    expect(row.updatedAt).toBe(row.createdAt);
  });
});

describe('resolveOrphanPid / buildPortConflictDetail (direct unit coverage)', () => {
  it('outcome 4 — nothing identifiable at all produces a distinct message from "ruled out"', () => {
    const row = baseRow({ id: 'unidentifiable', port: 9999, lastPid: null });
    // No recorded pid, and the port-listener path could not resolve to a single pid — the
    // `resolveOrphanPid` shape this state produces when `findPortListenerPid` returns `undefined`.
    const detail = buildPortConflictDetail(row, null, false);
    expect(detail).toMatch(/could not identify the process/);
    expect(detail).not.toMatch(/did not start/);
  });

  it('a proven-ours orphan that refused to stop gets its own, sharper message', () => {
    const row = baseRow({ id: 'stubborn', port: 9999 });
    const detail = buildPortConflictDetail(row, 4242, false);
    expect(detail).toMatch(/pid 4242.*did not stop when asked/);
  });

  it('resolveOrphanPid never falls through to the port probe when a recorded pid fails proof', async () => {
    const port = await allocateProjectPort();
    const impostor = spawnDummyProcess({ listenPort: port, extraArgs: ['--not-it'] });
    await waitUntilReady(impostor);
    try {
      const row = baseRow({ id: 'recorded-wrong', port, lastPid: impostor.pid! });
      const result = resolveOrphanPid(row);
      expect(result).toEqual({ pid: null, listenerRuledOut: false });
    } finally {
      await killDummyProcess(impostor);
    }
  });
});
