/**
 * @file One-shot migration: adopts the pre-supervisor "Half Six" espresso-window sandbox
 * (`apps/server/.jenzi-data/sandboxes/app` — a real vibe-coded app a user built through Jenzi
 * Vibecoding before `project-supervisor.ts` existed) as a real supervised project, so it shows up
 * in the projects grid and starts/stops like any other site.
 *
 * Why a script and not hand-editing `projects.json`: the source app predates the supervisor
 * entirely — no registry row, no `sites/<id>` directory, no allocated port — so this performs the
 * same sequence the UI's "New Project" flow would (`create()`, a filesystem copy into the new
 * project's own sandbox directory, `start()`), through the supervisor's real public verbs, the way
 * `apps/desktop/tests/project-lifecycle.test.ts` drives the same API.
 *
 * Idempotent: refuses if a project named {@link PROJECT_NAME} already exists, so re-running after
 * a partial failure cannot create a duplicate or double-copy files.
 *
 * Imports the app's own `dist/*.js` build — the compiled output `main.ts`'s `"main"` field points
 * Electron at — instead of `src/*.ts`, for one concrete reason: this script runs as a second, short
 * -lived Node process, potentially alongside the app's real Electron instance, and
 * `project-registry.ts`'s own module doc states that module is "the sole owner of its registry file
 * for the process's lifetime" — a guarantee that assumes exactly one process touches it. Importing
 * the exact build the running app was launched from keeps this script's behavior identical to that
 * process's own, rather than an independently-compiled approximation of it. It does not remove the
 * two-writer risk if the real app is running at the same moment this script mutates the registry —
 * see the caution printed at startup.
 *
 * Run: `node apps/desktop/scripts/adopt-half-six.ts` (Node >= 22.6 for native TypeScript support;
 * this repo runs Node 24). Paths below resolve from this file's own location, not `cwd`.
 */
import { cp, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { openCredentialVault } from '../dist/credential-vault.js';
import type { VaultCrypto } from '../dist/credential-vault.js';
import {
  rebaseProjectDirectories, resolveDesktopDataDir, resolveExistingServerDataDir,
} from '../dist/data-directories.js';
import { openProjectRegistry, resolveRegistryFile } from '../dist/project-registry.js';
import { createStorageDrivers } from '../dist/project-storage.js';
import { createProjectSupervisor } from '../dist/project-supervisor.js';

const PROJECT_NAME = 'half-six';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');

/** Resolves the sites root the same way as `main.ts`. */
function resolveEnvPath(envVar: string, fallback: string): string {
  const configured = (process.env[envVar] ?? '').trim();
  return configured.length > 0 ? path.resolve(configured) : path.resolve(fallback);
}

const sitesRoot = resolveEnvPath('JENZI_SITES_DIR', path.join(repoRoot, 'sites'));
const desktopDataDir = resolveDesktopDataDir(repoRoot);

const SOURCE_SANDBOX_DIR = path.join(resolveExistingServerDataDir(repoRoot), 'sandboxes', 'app');

/** Debris an earlier agent session left inside the source sandbox — never part of the generated
 *  app and never wanted in the new project's copy. `node_modules` is excluded for the ordinary
 *  reason (huge, and `bootSandbox()` runs `npm install` on every boot regardless of whether it is
 *  already present — see `sandbox-routes.ts`). Matched at the top level only: a real app file that
 *  happened to share one of these names one level deeper would not be caught, but none does here
 *  (verified against the source tree before writing this list). */
const EXCLUDED_TOP_LEVEL = new Set(['node_modules', '.playwright-mcp', 'header-check.png']);

/**
 * A `VaultCrypto` that performs no real encryption — deliberately, and only safe for this one
 * script's one call path. `project-storage.ts`'s `createSqliteStorageDriver` never calls
 * `vault.store`/`read`/`remove` (its header: "deliberately does nothing"), so for a `sqlite`-storage
 * project this vault is opened but never exercised. `openCredentialVault` still requires a working
 * `VaultCrypto` to open at all — it calls `isAvailable()` eagerly and refuses to boot if it returns
 * false (`credential-vault.ts`) — and the real one (`electron-crypto.ts`) needs Electron's
 * `safeStorage`, unavailable to a plain Node process. Do not reuse this for a script that provisions
 * `supabase` storage: that path does call `store`, and this would persist a credential in plaintext.
 */
const inertVaultCrypto: VaultCrypto = {
  isAvailable: () => true,
  encrypt: (plainText: string) => Buffer.from(plainText, 'utf8'),
  decrypt: (cipherText: Buffer) => cipherText.toString('utf8'),
};

async function assertSourceLooksRight(): Promise<void> {
  const indexHtml = path.join(SOURCE_SANDBOX_DIR, 'index.html');
  try {
    await stat(indexHtml);
  } catch {
    throw new Error(`expected ${indexHtml} to exist — is Half Six's sandbox still at ${SOURCE_SANDBOX_DIR}?`);
  }
}

async function main(): Promise<void> {
  console.log(`[adopt-half-six] sitesRoot=${sitesRoot}`);
  console.log(`[adopt-half-six] desktopDataDir=${desktopDataDir}`);
  console.warn(
    '[adopt-half-six] CAUTION: if the real desktop app is running right now, it holds this exact ' +
      'registry file open in memory and will overwrite this script\'s write the next time it persists ' +
      'anything. Confirm no other writer is active before running this against live data.',
  );

  await assertSourceLooksRight();

  const vault = await openCredentialVault({
    vaultFile: path.join(desktopDataDir, 'vault', 'credential-vault.json'),
    crypto: inertVaultCrypto,
    sitesRoot,
  });
  const storageDrivers = createStorageDrivers({ vault });
  const registry = await openProjectRegistry({
    registryFile: resolveRegistryFile({ dataDir: desktopDataDir }),
  });
  await rebaseProjectDirectories(registry, repoRoot, sitesRoot);
  const supervisor = createProjectSupervisor({ registry, sitesRoot, repoRoot, storageDrivers });

  const existing = registry.list().find((row) => row.name === PROJECT_NAME);
  if (existing !== undefined) {
    console.log(
      `[adopt-half-six] a project named "${PROJECT_NAME}" already exists (id ${existing.id}) — ` +
        'refusing to create a second one. Nothing changed.',
    );
    return;
  }

  const created = await supervisor.create({ name: PROJECT_NAME, storage: { kind: 'sqlite' } });
  const projectDir = path.join(sitesRoot, created.id);
  const targetSandboxDir = path.join(projectDir, 'sandboxes', 'app');

  console.log(
    `[adopt-half-six] created project ${created.id} on port ${created.port} — copying Half Six ` +
      `into ${targetSandboxDir}`,
  );
  await mkdir(targetSandboxDir, { recursive: true });
  await cp(SOURCE_SANDBOX_DIR, targetSandboxDir, {
    recursive: true,
    filter: (source) => {
      const rel = path.relative(SOURCE_SANDBOX_DIR, source);
      if (rel === '') return true; // the root directory itself
      const topLevel = rel.split(path.sep)[0]!;
      return !EXCLUDED_TOP_LEVEL.has(topLevel);
    },
  });

  console.log('[adopt-half-six] starting the project daemon');
  const started = await supervisor.start(created.id);
  console.log(`[adopt-half-six] status=${started.status} urls=${JSON.stringify(started.urls)}`);
  console.log(`[adopt-half-six] done. Project "${PROJECT_NAME}" (${created.id}) is on port ${created.port}.`);
  console.log(
    '[adopt-half-six] Note: GET / on that port boots the sandbox lazily (npm install + vite dev) on ' +
      'the first request — the first request may take a while.',
  );
}

main().catch((error: unknown) => {
  console.error('[adopt-half-six] failed:', error);
  process.exitCode = 1;
});
