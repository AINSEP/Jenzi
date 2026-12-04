import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openCredentialVault } from '../src/credential-vault.ts';
import { createStorageDrivers, resolveStorageDriver } from '../src/project-storage.ts';
import { createFakeVaultCrypto } from './helpers/fake-vault-crypto.ts';

let tmpDir: string;
let sitesRoot: string;

beforeEach(async () => {
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-storage-test-'));
  sitesRoot = await mkdtemp(path.join(os.tmpdir(), 'jenzi-storage-sites-'));
});

afterEach(async () => {
  await rm(tmpDir, { recursive: true, force: true });
  await rm(sitesRoot, { recursive: true, force: true });
});

async function makeDrivers() {
  const vault = await openCredentialVault({
    vaultFile: path.join(tmpDir, 'credential-vault.json'),
    crypto: createFakeVaultCrypto(),
    sitesRoot,
  });
  return createStorageDrivers({ vault });
}

describe('resolveStorageDriver', () => {
  it('resolves the sqlite driver', async () => {
    const drivers = await makeDrivers();
    const driver = resolveStorageDriver(drivers, 'sqlite');
    expect(driver.kind).toBe('sqlite');
  });

  it('refuses a kind with no registered driver — the check that keeps create() from stranding a project', async () => {
    const drivers = await makeDrivers();
    expect(() => resolveStorageDriver(drivers, 'supabase')).toThrow(
      /storage kind 'supabase' is not available yet/,
    );
  });

  it('refuses an entirely unknown kind the same way', async () => {
    const drivers = await makeDrivers();
    expect(() => resolveStorageDriver(drivers, 'neon')).toThrow(/storage kind 'neon' is not available yet/);
  });
});

describe('the sqlite driver', () => {
  it('provision() persists only {kind: sqlite}, with no secret to leak because there is none', async () => {
    const drivers = await makeDrivers();
    const driver = resolveStorageDriver(drivers, 'sqlite');
    await expect(driver.provision({ projectId: 'p1', config: { kind: 'sqlite' } })).resolves.toEqual({
      kind: 'sqlite',
    });
  });

  it('resolveEnv() contributes no environment variables', async () => {
    const drivers = await makeDrivers();
    const driver = resolveStorageDriver(drivers, 'sqlite');
    await expect(
      driver.resolveEnv({ projectId: 'p1', persisted: { kind: 'sqlite' } }),
    ).resolves.toEqual({});
  });

  it('teardown() is a no-op that never throws', async () => {
    const drivers = await makeDrivers();
    const driver = resolveStorageDriver(drivers, 'sqlite');
    await expect(driver.teardown({ projectId: 'p1' })).resolves.toBeUndefined();
  });
});
