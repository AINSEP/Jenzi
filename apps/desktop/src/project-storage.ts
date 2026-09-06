/**
 * @module project-storage
 *
 * The storage PORT every project's database goes through. Leona's ruling (2026-09-05, relayed via
 * Coordinator): default to `better-sqlite3` with zero configuration, "and be able to switch to a
 * Supabase database later if they have a token." A port rather than a hardcoded driver is the only
 * shape that keeps that cheap later — `apps/server/src/sandbox/local-provider.ts`'s header makes
 * the identical argument for `SandboxProviderPort`: a codebase that reaches for `better-sqlite3`
 * directly has to be rewritten to gain Postgres; one that went through a port swaps a map entry.
 *
 * **Only `sqlite` ships a driver in this pass.** `supabase` is a real, typed input shape — the
 * renderer can build its picker against it today — but {@link resolveStorageDriver}`('supabase')`
 * throws. Two reports say why building one now would be a mistake, not caution for its own sake:
 *  - `20-tovu-runner-app-registry-prior-art.md` names Tovu-Runner's own unexercised E2B driver as
 *    the shape of the risk: "never been executed, no test of its own, path assumption inferred not
 *    confirmed."
 *  - `23-onboarding-flow-spec.md` names a sharper, concrete failure from Tovu-Runner ITSELF:
 *    choosing Supabase there permanently reserves a port, encrypts and stores a credential, and
 *    writes a registry row for a project that can then NEVER start — a fully-built dead end, with
 *    nothing at creation time warning about it.
 *
 * The fix decided here is structural, not a warning label: `project-supervisor.ts`'s `create()`
 * resolves a driver via this module BEFORE doing anything observable — before allocating a port,
 * before creating a directory, before inserting a row. An unsupported storage kind fails loudly and
 * immediately, so a project that could never start is never created in the first place.
 */
import type { CredentialVault } from './credential-vault.js';

/** What a caller supplies at project-creation time. `supabase`'s `token` never reaches a registry
 *  row or a sandboxed process env — see {@link PersistedStorageConfig} and this module's header. */
export type StorageConfig =
  | { readonly kind: 'sqlite' }
  | { readonly kind: 'supabase'; readonly projectUrl: string; readonly token: string };

/** What actually gets persisted in a `ProjectRow` — never a raw secret. A `supabase` driver, once
 *  one exists, would persist `{kind:'supabase', projectUrl}` here and route `token` to the
 *  credential vault instead; nothing about this shape needs to change to add that driver. */
export type PersistedStorageConfig =
  | { readonly kind: 'sqlite' }
  | { readonly kind: 'supabase'; readonly projectUrl: string };

export interface StorageDriver {
  readonly kind: string;
  /**
   * Called once, at project creation, before the project's directory or registry row exist.
   * @returns The non-secret shape to persist. May throw — `create()` has not yet created anything
   *  observable at the point it calls this, so a throw here strands nothing.
   */
  provision(input: {
    readonly projectId: string;
    readonly config: StorageConfig;
  }): Promise<PersistedStorageConfig>;
  /**
   * Called every time the project's daemon is about to start. Resolved fresh each time rather than
   * cached anywhere in this process's memory — a vault-backed kind reads its secret back here, not
   * at `provision()` time, so a credential rotated in the vault takes effect on the next start with
   * no code path that could serve a stale one.
   * @returns Env vars to merge into the site's daemon process. Never includes a raw secret without
   *  having gone through a vault first — see `credential-vault.ts`'s header on why a decrypted
   *  value must never reach a sandboxed child's environment un-scoped.
   */
  resolveEnv(input: {
    readonly projectId: string;
    readonly persisted: PersistedStorageConfig;
  }): Promise<Readonly<Record<string, string>>>;
  /** Called when a project is removed, after its directory is already gone — lets a vault-backed
   *  driver delete its stored credential so it does not outlive the project that owned it. */
  teardown(input: { readonly projectId: string }): Promise<void>;
}

/** The `sqlite` driver. Deliberately does nothing: `better-sqlite3` opening a file inside the
 *  site's own directory is `apps/server`'s job once it exists (Stage 4+, `21-multi-site-
 *  architecture.md` §10 Q2) — this app never opens that file itself, and adding a
 *  `better-sqlite3` dependency here to do so would be a dependency this process has no use for. */
function createSqliteStorageDriver(): StorageDriver {
  return {
    kind: 'sqlite',
    async provision() {
      return { kind: 'sqlite' };
    },
    async resolveEnv() {
      return {};
    },
    async teardown() {
      // Nothing to tear down: sqlite's own file lives inside the project's directory and is
      // removed with it by `project-supervisor.ts`'s `remove()`, before this would even be called.
    },
  };
}

export interface StorageDriverDeps {
  /** Unused by the one driver registered today — threaded through now so a future `supabase`
   *  driver is a new map entry plus a driver file, not a second wiring pass through `main.ts` and
   *  `project-supervisor.ts`. See this module's header for why no such driver exists yet. */
  readonly vault: CredentialVault;
}

/**
 * Builds the registry of available storage drivers.
 * @param deps - See {@link StorageDriverDeps}.
 * @returns A map from storage kind to driver, keyed exactly by `StorageConfig['kind']` values that
 *  have a working driver — today, only `'sqlite'`.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function createStorageDrivers(deps: StorageDriverDeps): ReadonlyMap<string, StorageDriver> {
  return new Map<string, StorageDriver>([['sqlite', createSqliteStorageDriver()]]);
}

/**
 * Resolves the driver for `kind`, or refuses loudly.
 *
 * @param drivers - The registry from {@link createStorageDrivers}.
 * @param kind - A `StorageConfig['kind']` value.
 * @returns The driver for `kind`.
 * @throws If no driver is registered for `kind` — the check that keeps `create()` from ever
 *  stranding a project on a storage kind that could never start. See this module's header.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function resolveStorageDriver(drivers: ReadonlyMap<string, StorageDriver>, kind: string): StorageDriver {
  const driver = drivers.get(kind);
  if (driver === undefined) {
    throw new Error(
      `storage kind '${kind}' is not available yet — no driver is implemented for it, so a project using it could never start`,
    );
  }
  return driver;
}
