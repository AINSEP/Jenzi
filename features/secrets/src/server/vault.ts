import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { SealedSecret, VaultRecord } from '@jini-ai/core/contracts/vault';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { createVaultMetaParsers, InMemoryVaultRepo, SecretsVaultService } from '@jini-ai/platform/secrets/credential-sets';
import type { SecretField, SecretMetadata } from '../shared.ts';

export type ShippingCredential = {
  providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string;
};
export type CloudflareCredential = { providerId: 'cloudflare-pages'; accountId: string; project: string;
  purpose: 'public-web'; revision: number };
type ShipSlot = ShippingCredential | CloudflareCredential;
export type Entry = SecretMetadata & { shipping?: ShipSlot; secretId?: string };
export type Row = Entry & { credential: VaultRecord };
type Legacy = SecretMetadata & { shipping?: ShipSlot; sealed: SealedSecret };

export const fail = (message: string): never => { throw new ToolInputError({ message }); };
const damaged = (): never => fail('Jenzi could not open the secret store. Check its encryption key and file.');
const tokenNames = { github: 'GITHUB_TOKEN', 'github-pages': 'GITHUB_PAGES_TOKEN', 'cloudflare-pages': 'CLOUDFLARE_API_TOKEN' };
const legacyAad = ({ id, name, appId, shipping }: Legacy) =>
  JSON.stringify(['jenzi-secret-v1', id, appId ?? null, name, ...(shipping?.providerId === 'cloudflare-pages'
    ? [shipping.providerId, shipping.accountId, shipping.project, shipping.purpose, shipping.revision]
    : shipping ? [shipping.providerId, shipping.repository, shipping.account] : [])]);

async function checkFile(path: string) {
  const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  if (entry && !entry.isFile()) damaged();
}

function identity({ id, name, appId, shipping, secretId }: Entry) {
  return { id, kind: 'vendor' as const, workspaceId: appId ?? 'jenzi', ownerKey: 'jenzi.secrets',
    principalId: null, binding: JSON.stringify([name, shipping ?? null, secretId ?? null]) };
}

/** Keep all scopes under the same file lock, including when two shell bindings race to upgrade v1. */
export function credentialFile(dataDir: string, isId: (value: unknown) => value is string,
  reporter?: Pick<ErrorReporter, 'record'>) {
  // The owner sees one fixed message for every cause. Keep the reason, once each: the list is polled.
  const reported = new Set<string>();
  function unreadable(error: unknown): never {
    const { name, code } = error as NodeJS.ErrnoException;
    if (!reported.has(name + code)) {
      reported.add(name + code);
      // Facts only. A parser or cipher message could quote the stored file.
      reporter?.record({ error: new Error('The secret store could not be opened.', { cause: { name, code } }),
        step: 'Open the secret store', operation: 'jenzi.secrets' });
    }
    return damaged();
  }
  const filePath = join(dataDir, 'secrets.json');
  const keyFilePath = join(dataDir, '.jenzi-secrets-key');
  const keyring = new EnvOrFileKeyring({ env: { read: ({ name }) => process.env[name] }, envVarName: 'JENZI_SECRETS_KEY',
    keyFilePath, hkdfSalt: 'jenzi-secrets-v1', allowFileFallback: true, allowFileAutoGenerate: true });
  const sealer = new AesGcmSecretSealer({ keyring });
  const metaParsers = createVaultMetaParsers({});

  // The file transaction owns replacement. Each immutable credential has a fresh ID and revision 1.
  function service(entry: Entry) {
    const repo = new InMemoryVaultRepo({});
    const expected = identity(entry);
    const vault = new SecretsVaultService({ repo, keyring, sealer, metaParsers, now: () => new Date().toISOString(), newId: () => randomUUID(),
      authorize: async ({ action, context }) => {
        if ((action !== 'get' && action !== 'put') || context.workspaceId !== expected.workspaceId ||
            context.kind !== expected.kind || context.ownerKey !== expected.ownerKey || context.principalId !== null ||
            !('binding' in context) || context.binding !== expected.binding || !('id' in context) || context.id !== entry.id) damaged();
      } });
    return { repo, vault, expected };
  }

  async function seal(entry: Entry, value: string, fields: SecretField[] = []): Promise<Row> {
    await checkFile(keyFilePath);
    const { repo, vault, expected } = service(entry);
    const payload = { value, fields: fields.map(({ name, value }) => ({ name, value })) };
    await vault.put({ ...expected, provider: entry.name, label: entry.name, expectedRevision: null, payload,
      meta: { credentialType: 'custom', worksFor: [] } });
    const credential = await repo.find(expected);
    if (!credential) return damaged();
    const opened = await vault.get(expected, { provider: entry.name });
    if (JSON.stringify(opened?.payload) !== JSON.stringify(payload)) return damaged();
    return { ...entry, credential };
  }

  async function open(row: Row) {
    try {
      await checkFile(keyFilePath);
      const { repo, vault, expected } = service(row);
      await repo.put({ record: row.credential, expectedRevision: null });
      const result = await vault.get(expected, { provider: row.name });
      const payload = result?.payload;
      if (!payload || typeof payload.value !== 'string' || !Array.isArray(payload.fields)) return damaged();
      return { value: payload.value, fields: payload.fields as SecretField[] };
    } catch (error) { return unreadable(error); }
  }

  async function migrate(input: Legacy[]) {
    const rows: Row[] = [];
    // Seed ordinary names first so a connection never shadows an existing per-app value.
    for (const row of [...input].sort((a, b) => Number(Boolean(a.shipping)) - Number(Boolean(b.shipping)))) {
      const { id, name, appId, shipping } = row;
      const value = await sealer.open({ sealed: row.sealed }, { aad: legacyAad(row) });
      if (!shipping) { rows.push(await seal({ id, name, appId }, value)); continue; }
      if (!appId || !Object.hasOwn(tokenNames, shipping.providerId) || name !== 'jenzi.shipping.' + shipping.providerId) return damaged();
      let secretId: string | undefined;
      if (shipping.providerId === 'cloudflare-pages' || value !== 'stored-on-the-secrets-page') {
        const key = tokenNames[shipping.providerId];
        let alias = key;
        for (let i = 1; rows.some(other => other.name === alias && other.appId === appId); i++) {
          alias = key + '_LEGACY' + (i === 1 ? '' : '_' + i);
        }
        const token = await seal({ id: randomUUID(), name: alias, appId }, value);
        rows.push(token);
        if (shipping.providerId === 'cloudflare-pages') secretId = token.id;
      }
      rows.push(await seal({ id, name, appId, shipping, secretId }, 'configured'));
    }
    return rows;
  }

  async function load() {
    await checkFile(filePath);
    const text = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '{"version":2,"rows":[]}';
    });
    try {
      const file = JSON.parse(text);
      const legacy = Array.isArray(file);
      const rows = legacy ? file : file?.version === 2 && file.rows;
      if (!Array.isArray(rows)) return damaged();
      const ids = new Set<string>();
      for (const row of rows) {
        if (!isId(row.id) || ids.has(row.id) || (row.appId !== undefined && !isId(row.appId)) ||
            typeof row.name !== 'string' || !(legacy ? row.sealed : row.credential?.sealed)) return damaged();
        ids.add(row.id);
      }
      if (legacy) await checkFile(keyFilePath);
      return { rows: legacy ? await migrate(rows) : rows as Row[], legacy };
    } catch (error) { return unreadable(error); }
  }

  async function transaction<T>(change: (rows: Row[]) => Promise<T> | T, signal?: AbortSignal) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    return withFileLock({ lockPath: filePath + '.lock', async run(lock) {
      signal?.throwIfAborted();
      const { rows, legacy } = await load();
      const result = await change(rows);
      signal?.throwIfAborted();
      if (legacy || signal) {
        await lock.assertHeld({});
        signal?.throwIfAborted();
        await writeJsonFileAtomicAsync({ filePath, data: { version: 2, rows } }, { mode: 0o600 });
      }
      return result;
    } });
  }
  return { open, seal, read: () => transaction(rows => rows),
    mutate: <T>(signal: AbortSignal, change: (rows: Row[]) => Promise<T> | T) => transaction(change, signal) };
}
