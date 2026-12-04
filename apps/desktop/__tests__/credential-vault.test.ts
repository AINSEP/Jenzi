import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  assertVaultOutsideSites,
  CredentialVaultUnavailableError,
  openCredentialVault,
  resolveVaultFile,
} from '../src/credential-vault.ts';
import { createFakeVaultCrypto } from './helpers/fake-vault-crypto.ts';

let tmpDir: string;
let sitesRoot: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-vault-test-'));
  sitesRoot = await mkdtemp(path.join(os.tmpdir(), 'jenzi-vault-sites-'));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
  await rm(sitesRoot, { recursive: true, force: true });
});

describe('assertVaultOutsideSites', () => {
  it('allows a vault directory outside sitesRoot', () => {
    expect(() => assertVaultOutsideSites({ vaultDir: tmpDir, sitesRoot })).not.toThrow();
  });

  it('refuses a vault directory equal to sitesRoot', () => {
    expect(() => assertVaultOutsideSites({ vaultDir: sitesRoot, sitesRoot })).toThrow(/sandboxed site/);
  });

  it('refuses a vault directory nested inside sitesRoot', () => {
    expect(() =>
      assertVaultOutsideSites({ vaultDir: path.join(sitesRoot, 'some-project', 'vault'), sitesRoot }),
    ).toThrow(/sandboxed site/);
  });
});

describe('openCredentialVault', () => {
  it('refuses to open when encryption is unavailable, rather than falling back to plaintext', async () => {
    await expect(
      openCredentialVault({
        vaultFile: resolveVaultFile({ vaultDir: tmpDir }),
        crypto: createFakeVaultCrypto({ available: false }),
        sitesRoot,
      }),
    ).rejects.toBeInstanceOf(CredentialVaultUnavailableError);
  });

  it('refuses a vault file located inside sitesRoot', async () => {
    await expect(
      openCredentialVault({
        vaultFile: resolveVaultFile({ vaultDir: sitesRoot }),
        crypto: createFakeVaultCrypto(),
        sitesRoot,
      }),
    ).rejects.toThrow(/sandboxed site/);
  });

  it('stores and reads back a secret', async () => {
    const vault = await openCredentialVault({
      vaultFile: resolveVaultFile({ vaultDir: tmpDir }),
      crypto: createFakeVaultCrypto(),
      sitesRoot,
    });
    await vault.store('project-1', 'super-secret-token');
    await expect(vault.read('project-1')).resolves.toBe('super-secret-token');
  });

  it('returns null for a key that was never stored', async () => {
    const vault = await openCredentialVault({
      vaultFile: resolveVaultFile({ vaultDir: tmpDir }),
      crypto: createFakeVaultCrypto(),
      sitesRoot,
    });
    await expect(vault.read('never-stored')).resolves.toBeNull();
  });

  it('remove() is idempotent for a key that was never stored', async () => {
    const vault = await openCredentialVault({
      vaultFile: resolveVaultFile({ vaultDir: tmpDir }),
      crypto: createFakeVaultCrypto(),
      sitesRoot,
    });
    await expect(vault.remove('never-stored')).resolves.toBeUndefined();
  });

  it('removes a stored secret so a later read sees nothing', async () => {
    const vault = await openCredentialVault({
      vaultFile: resolveVaultFile({ vaultDir: tmpDir }),
      crypto: createFakeVaultCrypto(),
      sitesRoot,
    });
    await vault.store('project-1', 'token-a');
    await vault.remove('project-1');
    await expect(vault.read('project-1')).resolves.toBeNull();
  });

  it('persists across a fresh vault handle on the same file', async () => {
    const vaultFile = resolveVaultFile({ vaultDir: tmpDir });
    const first = await openCredentialVault({ vaultFile, crypto: createFakeVaultCrypto(), sitesRoot });
    await first.store('project-1', 'durable-secret');

    const second = await openCredentialVault({ vaultFile, crypto: createFakeVaultCrypto(), sitesRoot });
    await expect(second.read('project-1')).resolves.toBe('durable-secret');
  });

  it('never persists the plaintext secret on disk', async () => {
    const vaultFile = resolveVaultFile({ vaultDir: tmpDir });
    const vault = await openCredentialVault({ vaultFile, crypto: createFakeVaultCrypto(), sitesRoot });
    await vault.store('project-1', 'do-not-leak-this');

    const raw = await readFile(vaultFile, 'utf8');
    expect(raw).not.toContain('do-not-leak-this');
  });

  it('serializes concurrent stores so none are silently dropped', async () => {
    // Adversarial aggregate case, mirroring `project-registry.test.ts`'s identical concern: N
    // concurrent `store()` calls racing the in-memory `entries` object must not let two writers
    // each read the same snapshot and overwrite each other's key.
    const vaultFile = resolveVaultFile({ vaultDir: tmpDir });
    const vault = await openCredentialVault({ vaultFile, crypto: createFakeVaultCrypto(), sitesRoot });
    await Promise.all(
      Array.from({ length: 20 }, (_, index) => vault.store(`project-${index}`, `secret-${index}`)),
    );
    for (let index = 0; index < 20; index += 1) {
      await expect(vault.read(`project-${index}`)).resolves.toBe(`secret-${index}`);
    }
  });
});
