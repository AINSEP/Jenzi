/**
 * The full create -> provision -> allocate-port -> spawn -> answer-HTTP -> reconcile -> stop cycle,
 * end to end, against a REAL `apps/server` daemon — the one path none of this repo's other tests
 * exercise in full. `project-supervisor.test.ts` covers start/stop and the four `reconcile()`
 * outcomes in isolation (each seeded directly via `registry.insert`); this file instead drives the
 * whole sequence through the supervisor's own public verbs, on one project, in the order an operator
 * (or `main.ts`'s boot sequence) would actually produce it — including re-reading the registry file
 * from disk rather than trusting the in-memory `ProjectRegistry.list()`, since "does this survive
 * being written to a real file" is exactly the question a mocked registry could never answer.
 *
 * Uses scratch `JENZI_SITES_DIR` / `JENZI_DESKTOP_DATA_DIR` env vars, resolved the same way `main.ts`
 * resolves them, so this test exercises the same env-var wiring the real app boots with rather than
 * bypassing it by constructing tempdirs directly.
 */
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProcessAlive } from '@jini-ai/sidecar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openCredentialVault } from '../src/credential-vault.ts';
import { isProjectProcess } from '../src/project-identity.ts';
import { isPortFree } from '../src/project-ports.ts';
import { openProjectRegistry, resolveRegistryFile } from '../src/project-registry.ts';
import { createStorageDrivers } from '../src/project-storage.ts';
import { createProjectSupervisor, type ProjectSupervisor } from '../src/project-supervisor.ts';
import { createFakeVaultCrypto } from './helpers/fake-vault-crypto.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Mirrors `main.ts`'s own private `resolveEnvPath` exactly, so this test resolves the two env vars
 *  the same way the real app would rather than assuming its own convention. */
function resolveEnvPath(envVar: string, fallback: string): string {
  const configured = (process.env[envVar] ?? '').trim();
  return configured.length > 0 ? path.resolve(configured) : path.resolve(fallback);
}

describe('project lifecycle (real apps/server daemon, end to end)', () => {
  let scratchBase: string;
  let sitesRoot: string;
  let desktopDataDir: string;
  let registryFile: string;

  async function buildSupervisor(): Promise<ProjectSupervisor> {
    const vault = await openCredentialVault({
      vaultFile: path.join(desktopDataDir, 'vault', 'credential-vault.json'),
      crypto: createFakeVaultCrypto(),
      sitesRoot,
    });
    const storageDrivers = createStorageDrivers({ vault });
    const registry = await openProjectRegistry({ registryFile });
    return createProjectSupervisor({ registry, sitesRoot, repoRoot, storageDrivers });
  }

  async function readRegistryFile(): Promise<{ projects: Array<Record<string, unknown>> }> {
    return JSON.parse(await readFile(registryFile, 'utf8'));
  }

  let supervisorA: ProjectSupervisor;
  let projectId: string;
  let projectPort: number;
  let projectDir: string;
  let firstPid: number;
  let vibecodingPort: number;

  beforeAll(async () => {
    scratchBase = await mkdtemp(path.join(os.tmpdir(), 'jenzi-project-lifecycle-'));
    process.env.JENZI_SITES_DIR = path.join(scratchBase, 'sites');
    process.env.JENZI_DESKTOP_DATA_DIR = path.join(scratchBase, 'desktop-data');
    sitesRoot = resolveEnvPath('JENZI_SITES_DIR', '');
    desktopDataDir = resolveEnvPath('JENZI_DESKTOP_DATA_DIR', '');
    registryFile = resolveRegistryFile({ dataDir: desktopDataDir });
    supervisorA = await buildSupervisor();
  });

  afterAll(async () => {
    delete process.env.JENZI_SITES_DIR;
    delete process.env.JENZI_DESKTOP_DATA_DIR;
    await rm(scratchBase, { recursive: true, force: true });
  });

  it('create() writes a registry row to disk and provisions a real, empty site directory', async () => {
    const created = await supervisorA.create({ name: 'QA Verification Site', storage: { kind: 'sqlite' } });
    projectId = created.id;
    projectPort = created.port;
    projectDir = path.join(sitesRoot, created.id);

    // Re-read the file rather than trust `registry.list()` — the question is whether `create()`
    // survives a real write, not whether the in-memory copy agrees with itself.
    const onDisk = await readRegistryFile();
    expect(onDisk.projects).toHaveLength(1);
    expect(onDisk.projects[0]!.id).toBe(projectId);
    expect(onDisk.projects[0]!.status).toBe('stopped');

    expect((await stat(projectDir)).isDirectory()).toBe(true);
    // Nothing to provision for `sqlite` (project-storage.ts's driver does nothing at provision
    // time) — the directory exists but is empty until `start()` gives `apps/server` a `JENZI_DATA_DIR`
    // to write into.
    await expect(readdir(projectDir)).resolves.toEqual([]);
  });

  it(
    'start() allocates a real port, spawns a proven daemon, and the site answers /api/health',
    async () => {
      const started = await supervisorA.start(projectId);
      expect(started.status).toBe('running');
      expect(started.urls?.site).toBe(`http://127.0.0.1:${projectPort}`);

      const onDisk = await readRegistryFile();
      firstPid = onDisk.projects[0]!.lastPid as number;
      expect(isProcessAlive(firstPid)).toBe(true);
      // The argv proof, not merely "a pid exists" — see project-identity.ts's header.
      expect(isProjectProcess(firstPid, { id: projectId, port: projectPort })).toBe(true);

      // apps/server's own runtime state now lives under the project's directory (its JENZI_DATA_DIR).
      const dirAfterStart = await readdir(projectDir);
      expect(dirAfterStart).toContain('daemon.json');
      expect(dirAfterStart).toContain('logs');

      const health = await fetch(`http://127.0.0.1:${projectPort}/api/health`);
      expect(health.status).toBe(200);
      const body = (await health.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    },
    30_000,
  );

  it(
    'opens the renamed vibecoding section with a project-scoped API proxy and keeps old links working',
    async () => {
      const project = supervisorA.list().find((item) => item.id === projectId)!;
      const url = project.urls!.vibecoding;
      expect(url).toBe(`http://127.0.0.1:${projectPort}/vibecoding`);

      const legacy = await fetch(`http://127.0.0.1:${projectPort}/studio`, { redirect: 'manual' });
      expect(legacy.status).toBe(302);
      expect(legacy.headers.get('location')).toBe('/vibecoding');

      const redirect = await fetch(url, { redirect: 'manual' });
      expect(redirect.status).toBe(302);
      const target = redirect.headers.get('location')!;
      vibecodingPort = Number(new URL(target).port);
      expect(vibecodingPort).not.toBe(projectPort);
      const page = await fetch(target);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<title>Jenzi Vibecoding</title>');

      // The browser gets authenticated daemon access only through this UI's server-side proxy.
      const direct = await fetch(`http://127.0.0.1:${projectPort}/api/agents`);
      expect(direct.status).toBe(401);
      const proxied = await fetch(new URL('/api/agents', target));
      expect(proxied.status).toBe(200);
      const status = await fetch(new URL('/api/sandbox/state', target));
      expect(status.status).toBe(200);
      expect(await status.json()).toEqual({ booted: false, previewUrl: null });

      const reopened = await fetch(url, { redirect: 'manual' });
      expect(reopened.headers.get('location')).toBe(target);
    },
    60_000,
  );

  it(
    'reconcile() from a second supervisor instance proves, reclaims, and stops the still-live orphan',
    async () => {
      // Simulates an app restart: a brand-new supervisor, sharing only the on-disk registry and
      // sites files — none of supervisorA's in-memory `trackedPids` — while the real daemon started
      // above is still alive and was never told to stop.
      //
      // This is NOT a bug to "fix" if it looks surprising: `project-supervisor.ts`'s module header
      // (outcome 1) documents that `reconcile()` deliberately never adopts a still-running orphan as
      // the project's live process, even after proving via `isProjectProcess`'s argv check that it is
      // genuinely this project's own daemon. It terminates the orphan and marks the row `stopped` —
      // auto-starting (or silently re-adopting) a project on the operator's behalf is a product
      // decision nobody has made. So "found it again" here means "identified it, killed it, and
      // reported stopped", not "left it running and marked it live".
      const supervisorB = await buildSupervisor();
      await supervisorB.reconcile();

      const onDisk = await readRegistryFile();
      const row = onDisk.projects[0]!;
      expect(row.status).toBe('stopped');
      expect(row.lastPid).toBeNull();
      expect(row.statusDetail).toBeNull();

      expect(isProcessAlive(firstPid)).toBe(false);
      await expect(isPortFree(projectPort)).resolves.toBe(true);
      await expect(isPortFree(vibecodingPort)).resolves.toBe(true);
    },
    15_000,
  );

  it(
    'stop() frees the port and leaves desiredState/status/lastPid mutually consistent',
    async () => {
      // A clean second start/stop cycle on supervisorB, kept separate from the reconcile test above
      // so this evidence is not entangled with reconcile's own kill.
      const supervisorB = await buildSupervisor();
      const restarted = await supervisorB.start(projectId);
      expect(restarted.status).toBe('running');

      const stopped = await supervisorB.stop(projectId);
      expect(stopped.status).toBe('stopped');
      expect(stopped.urls).toBeNull();

      const onDisk = await readRegistryFile();
      const row = onDisk.projects[0]!;
      expect(row.desiredState).toBe('stopped');
      expect(row.status).toBe('stopped');
      expect(row.lastPid).toBeNull();
      await expect(isPortFree(projectPort)).resolves.toBe(true);

      // Leave nothing registered behind for a run after this one.
      await supervisorB.remove(projectId);
      await expect(readRegistryFile()).resolves.toEqual({ version: 1, projects: [] });
      await expect(stat(projectDir)).rejects.toThrow();
    },
    30_000,
  );
});
