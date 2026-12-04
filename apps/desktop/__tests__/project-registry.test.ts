import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openProjectRegistry, resolveRegistryFile, type ProjectRow } from '../src/project-registry.ts';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-registry-test-'));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
});

function makeRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? 'proj-1',
    name: overrides.name ?? 'Harbor & Vine',
    projectDir: overrides.projectDir ?? '/tmp/jenzi-sites/proj-1',
    port: overrides.port ?? 41200,
    desiredState: overrides.desiredState ?? 'stopped',
    status: overrides.status ?? 'stopped',
    statusDetail: overrides.statusDetail ?? null,
    lastPid: overrides.lastPid ?? null,
    storage: overrides.storage ?? { kind: 'sqlite' },
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('openProjectRegistry', () => {
  it('starts empty when no registry file exists yet', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    expect(registry.list()).toEqual([]);
  });

  it('persists an inserted row and reloads it in a fresh registry handle', async () => {
    const registryFile = resolveRegistryFile({ dataDir: tmpDir });
    const first = await openProjectRegistry({ registryFile });
    await first.insert(makeRow());

    const second = await openProjectRegistry({ registryFile });
    expect(second.list()).toHaveLength(1);
    expect(second.get('proj-1')?.name).toBe('Harbor & Vine');
  });

  it('rejects a second project with the same id', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await registry.insert(makeRow({ id: 'dup', port: 1 }));
    await expect(registry.insert(makeRow({ id: 'dup', port: 2 }))).rejects.toThrow(/already exists/);
  });

  it('rejects a second project on the same port — two projects must never share a URL', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await registry.insert(makeRow({ id: 'a', port: 5000, projectDir: '/tmp/a' }));
    await expect(registry.insert(makeRow({ id: 'b', port: 5000, projectDir: '/tmp/b' }))).rejects.toThrow(
      /port 5000/,
    );
  });

  it('rejects a second project on the same directory — data loss otherwise', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await registry.insert(makeRow({ id: 'a', port: 1, projectDir: '/tmp/shared' }));
    await expect(
      registry.insert(makeRow({ id: 'b', port: 2, projectDir: '/tmp/shared' })),
    ).rejects.toThrow(/directory/);
  });

  it('update() merges a patch and bumps updatedAt without touching unrelated fields', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    const inserted = makeRow({ updatedAt: '2020-01-01T00:00:00.000Z' });
    await registry.insert(inserted);

    const updated = await registry.update('proj-1', { status: 'running', lastPid: 4242 });
    expect(updated.status).toBe('running');
    expect(updated.lastPid).toBe(4242);
    expect(updated.name).toBe(inserted.name);
    // desiredState must survive an update that never mentions it — the whole point of keeping it
    // a separate column from `status` (this module's header).
    expect(updated.desiredState).toBe('stopped');
    expect(updated.updatedAt).not.toBe('2020-01-01T00:00:00.000Z');
  });

  it('update() throws for an unknown id', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await expect(registry.update('nope', { status: 'running' })).rejects.toThrow(/does not exist/);
  });

  it('remove() is idempotent for a project that does not exist', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await expect(registry.remove('never-existed')).resolves.toBeUndefined();
  });

  it('remove() deletes the row and frees its port/dir for reuse', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await registry.insert(makeRow({ id: 'gone', port: 6000, projectDir: '/tmp/gone' }));
    await registry.remove('gone');
    expect(registry.get('gone')).toBeUndefined();
    // Re-inserting on the freed port/dir must succeed — a stale uniqueness check would be its own
    // bug distinct from the one this whole module exists to prevent.
    await expect(registry.insert(makeRow({ id: 'new', port: 6000, projectDir: '/tmp/gone' }))).resolves.toBeUndefined();
  });

  it('serializes concurrent inserts so none are silently dropped', async () => {
    // Adversarial aggregate case: N `create()` calls racing the in-memory `rows` array
    // (`project-registry.ts`'s header) must not let two writers both read the same snapshot and
    // each append to it, losing one insert.
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        registry.insert(makeRow({ id: `concurrent-${index}`, port: 7000 + index, projectDir: `/tmp/c-${index}` })),
      ),
    );
    expect(registry.list()).toHaveLength(20);

    // And the final on-disk file must agree with the in-memory view — the atomic-write chain's
    // whole job.
    const reopened = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    expect(reopened.list()).toHaveLength(20);
  });

  it('isPortTaken / isDirTaken exclude the row being checked against itself', async () => {
    const registry = await openProjectRegistry({ registryFile: resolveRegistryFile({ dataDir: tmpDir }) });
    await registry.insert(makeRow({ id: 'self', port: 8000, projectDir: '/tmp/self' }));
    expect(registry.isPortTaken(8000)).toBe(true);
    expect(registry.isPortTaken(8000, 'self')).toBe(false);
    expect(registry.isDirTaken('/tmp/self')).toBe(true);
    expect(registry.isDirTaken('/tmp/self', 'self')).toBe(false);
  });
});
