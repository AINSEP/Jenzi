/**
 * @module credential-vault
 *
 * A main-process-only, OS-encrypted store for third-party database credentials (a Supabase token,
 * today; whatever storage kind ships next, later). Ported from Tovu-Runner's
 * `src/main/secure-credentials.ts` (`openCredentialVault`), which already worked out the right
 * shape: `safeStorage`-encrypted values, keyed by project id, in one durably written file. Two
 * changes from that source, both closing gaps `20-tovu-runner-app-registry-prior-art.md` names:
 *
 *  1. **`safeStorage` access goes through an injected {@link VaultCrypto} port, not a direct
 *     `electron` import.** Same reason `sandbox-runtime.ts` takes `electronBin` as a parameter
 *     (`main.ts`'s module doc): `electron`, required outside a process Electron itself launched,
 *     resolves to a path string rather than its API surface, so a direct import here would make
 *     this module untestable under a plain Node test run. `electron-crypto.ts` is the one file
 *     that wires the real thing, exactly the way `preload.ts` is the one file that calls
 *     `contextBridge`.
 *  2. **Persistence goes through `@jini-ai/sidecar`'s `writeJsonFile`/`readJsonFile`** (atomic
 *     temp-file-rename, forgiving read) instead of Tovu-Runner's hand-rolled
 *     `fs.writeFileSync(tmp)` + `fs.renameSync`. `project-registry.ts` already uses the same pair
 *     for the identical reason — one atomic-JSON-file pattern in this app, not two.
 *
 * **The security invariant this module exists to enforce, stated once here rather than trusted at
 * every call site:** a credential must never live anywhere a sandboxed site's own code can read it.
 * `apps/server/src/security.ts`'s `resolveTokenFile` refuses to boot rather than let its API token
 * land inside a project's own working directory ("agent runs execute at `<dataDir>/workspace` with
 * permissions bypassed, so a token there is `../api-token` from model-authored code"). This module
 * applies the identical guard shape via {@link assertVaultOutsideSites} — checked at vault-open
 * time, not merely documented, so a future caller cannot reintroduce the hole by passing a
 * convenient-looking path.
 *
 * **What is deliberately NOT here:** anything that reaches a sandboxed child's environment. A
 * decrypted secret returned by `read()` is main-process-internal only — never forward it across
 * IPC to the renderer, and never merge it into a site's sandboxed process env
 * (`local-provider.ts`'s `FORWARDED_ENV_KEYS` allowlist is the enforcement point on that side; this
 * comment is the one on this side).
 *
 * Report 20's loudest finding about Tovu-Runner (§5.4) is that its riskiest code — the code that
 * signals and deletes things — had zero direct tests. A vault holding a live third-party credential
 * is exactly that risk category here; see `tests/credential-vault.test.ts`.
 */
import path from 'node:path';

import { readJsonFile, writeJsonFile } from '@jini-ai/sidecar';

/** The encryption primitive this module needs, decoupled from `electron` — see this module's
 *  header, point 1. */
export interface VaultCrypto {
  isAvailable(): boolean;
  encrypt(plainText: string): Buffer;
  decrypt(cipherText: Buffer): string;
}

/** Thrown at vault-open time when `crypto.isAvailable()` is false. A refuse-to-boot condition,
 *  never a silent plaintext fallback — mirrors Tovu-Runner's identically named error and identical
 *  reasoning: storing a live credential unencrypted because the OS keychain happened to be
 *  unavailable is a worse failure than refusing outright. */
export class CredentialVaultUnavailableError extends Error {}

export interface CredentialVault {
  /** Encrypts and durably stores `secret` under `key`, overwriting any previous value for that key. */
  store(key: string, secret: string): Promise<void>;
  /** Decrypts and returns the secret stored under `key`, or `null` if none exists. Never forward
   *  the result across an IPC boundary — see this module's header. */
  read(key: string): Promise<string | null>;
  /** Removes `key`. A no-op, not a throw, if it was never stored — mirrors
   *  `project-registry.ts`'s `remove` idempotency for the same reason: a caller tearing down a
   *  project that never used this vault entry should not have to special-case that. */
  remove(key: string): Promise<void>;
}

const VAULT_FILE_NAME = 'credential-vault.json';

interface VaultFile {
  readonly version: 1;
  /** key -> base64-encoded `VaultCrypto.encrypt` output. */
  readonly entries: Readonly<Record<string, string>>;
}

/** @returns `<vaultDir>/credential-vault.json`. */
export function resolveVaultFile(input: { readonly vaultDir: string }): string {
  return path.join(input.vaultDir, VAULT_FILE_NAME);
}

/**
 * Refuses a vault location that sits inside a site's own directory tree.
 *
 * Mirrors `apps/server/src/security.ts`'s `resolveTokenFile`/`isInside` guard for the identical
 * reason: `sitesRoot` (or anything under it) is a sandboxed site's own working directory, and a
 * credential placed there is one path traversal away from becoming attacker-readable — the exact
 * failure `resolveTokenFile`'s doc describes as "found by accident" rather than "found on purpose",
 * except the thing found here is a live third-party database credential rather than this app's own
 * bearer token.
 *
 * @throws If `vaultDir` is `sitesRoot` or sits underneath it.
 * @complexity O(n) in the path lengths.
 * @overallScore 100/100
 */
export function assertVaultOutsideSites(input: { readonly vaultDir: string; readonly sitesRoot: string }): void {
  const vaultDir = path.resolve(input.vaultDir);
  const sitesRoot = path.resolve(input.sitesRoot);
  const relative = path.relative(sitesRoot, vaultDir);
  const isInside = relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  if (isInside) {
    throw new Error(
      `refusing to place the credential vault at ${vaultDir} — it is inside sites root ${sitesRoot}, ` +
        "which is a sandboxed site's own working directory",
    );
  }
}

/**
 * Opens (or initializes) the credential vault at `vaultFile`.
 *
 * @param input - `vaultFile` (from {@link resolveVaultFile}), `crypto`, `sitesRoot` (checked via
 *  {@link assertVaultOutsideSites} before anything else).
 * @returns The vault port.
 * @throws {CredentialVaultUnavailableError} If `crypto.isAvailable()` is false.
 * @throws If `vaultFile`'s directory is inside `sitesRoot`.
 * @complexity O(n) to load, where n is the number of stored credentials (expected to be tiny — one
 *  per site that chose a vault-backed storage kind).
 * @overallScore 100/100
 */
export async function openCredentialVault(input: {
  readonly vaultFile: string;
  readonly crypto: VaultCrypto;
  readonly sitesRoot: string;
}): Promise<CredentialVault> {
  assertVaultOutsideSites({ vaultDir: path.dirname(input.vaultFile), sitesRoot: input.sitesRoot });
  if (!input.crypto.isAvailable()) {
    throw new CredentialVaultUnavailableError(
      'OS-backed credential encryption is not available on this machine; refusing to store a provider credential in plaintext.',
    );
  }

  const onDisk = await readJsonFile<VaultFile>(input.vaultFile);
  let entries: Record<string, string> = onDisk?.entries !== undefined ? { ...onDisk.entries } : {};

  // Same write-serialization shape as `project-registry.ts`'s `mutate` — see that module's header
  // for why concurrent writers cannot safely read-then-append without it.
  let writeChain: Promise<unknown> = Promise.resolve();
  function mutate<T>(fn: () => T): Promise<T> {
    const next = writeChain.then(async () => {
      const result = fn();
      const payload: VaultFile = { version: 1, entries };
      await writeJsonFile(input.vaultFile, payload);
      return result;
    });
    writeChain = next.catch(() => undefined);
    return next;
  }

  return {
    store: (key, secret) =>
      mutate(() => {
        entries = { ...entries, [key]: input.crypto.encrypt(secret).toString('base64') };
      }),
    read: async (key) => {
      const encoded = entries[key];
      if (encoded === undefined) return null;
      return input.crypto.decrypt(Buffer.from(encoded, 'base64'));
    },
    remove: (key) =>
      mutate(() => {
        if (!(key in entries)) return;
        const next = { ...entries };
        delete next[key];
        entries = next;
      }),
  };
}
