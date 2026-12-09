import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { VaultContext } from '@jini-ai/core/contracts/vault';
import { SqlSecretsVaultRepo, type SecretsVaultDatabase } from '@jini-ai/db/secrets-vault';
import type { KyselyKernel } from '@jini-ai/db/kernel';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { createVaultMetaParsers, SecretsVaultService } from '@jini-ai/platform/secrets/credential-sets';
import { endpoint } from './vendor.ts';

export class ExecutionCredentialValidation extends Error {}
export const workspaceId = 'jenzi-local-profile';
export const credentialSchema = () => readFileSync(new URL('./credentials-schema.sql', import.meta.url), 'utf8');

type CredentialInput = { workspaceId: string; principalId: string; protocol?: unknown; providerId?: unknown;
  baseUrl?: unknown; apiKey?: unknown };

export function bindCredentials(dataDir: string, kernel: KyselyKernel<SecretsVaultDatabase>, ownerId: string) {
  const repo = new SqlSecretsVaultRepo({ kernel });
  const keyFilePath = join(dataDir, '.jenzi-secrets-key');
  const keyring = new EnvOrFileKeyring({
    env: { read: ({ name }) => process.env[name] }, envVarName: 'JENZI_SECRETS_KEY', keyFilePath,
    hkdfSalt: 'jenzi-secrets-v1', allowFileFallback: true, allowFileAutoGenerate: true,
  });
  const sealer = new AesGcmSecretSealer({ keyring });
  const ctx: VaultContext = { workspaceId, kind: 'personal-execution', ownerKey: 'jenzi', principalId: ownerId, binding: null };
  const identity = (scope: { workspaceId: string; principalId: string }) => {
    if (scope.workspaceId !== workspaceId || scope.principalId !== ownerId) throw new Error('Local owner profile required.');
    return ctx;
  };
  const vault = new SecretsVaultService({
    repo, keyring, sealer, metaParsers: createVaultMetaParsers({}),
    authorize: async ({ context }) => { if (context.workspaceId !== workspaceId || context.principalId !== ownerId ||
      context.kind !== ctx.kind || context.ownerKey !== ctx.ownerKey) throw new Error('Local owner profile required.'); },
    now: () => new Date().toISOString(), newId: randomUUID,
  });
  async function checkKeyFile() {
    const entry = await lstat(keyFilePath).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    if (entry && !entry.isFile()) throw new Error('Jenzi could not open the encryption key file.');
  }
  async function status(scope: { workspaceId: string; principalId: string }) {
    const row = await repo.findOne(identity(scope));
    const isSet = Boolean(row?.sealed);
    return {
      isSet, masked: isSet && row?.last4 ? '••••' + row.last4 : null,
      protocol: typeof row?.meta.protocol === 'string' ? row.meta.protocol : null, providerId: row?.provider ?? null,
      baseUrl: typeof row?.meta.baseUrl === 'string' ? row.meta.baseUrl : null,
    };
  }
  async function save(input: CredentialInput) {
    const scope = identity(input);
    const baseUrl = endpoint(input.protocol, input.providerId, input.baseUrl);
    if (!baseUrl) throw new ExecutionCredentialValidation('Choose a supported provider and its fixed vendor endpoint.');
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    if (!apiKey || apiKey.length > 16_384 || /[\r\n]/.test(apiKey)) {
      throw new ExecutionCredentialValidation('Enter a non-empty API key of at most 16,384 characters.');
    }
    const current = await repo.findOne(scope);
    await checkKeyFile();
    await vault.put({ ...scope, id: current?.id, expectedRevision: current?.revision ?? null,
      provider: input.providerId as string, label: 'AI execution',
      meta: { protocol: input.protocol as string, baseUrl }, payload: { apiKey },
      hintToken: apiKey });
    return status(input);
  }
  async function disconnect(input: { workspaceId: string; principalId: string }) {
    const scope = identity(input);
    const row = await repo.findOne(scope);
    if (row) await vault.delete({ ...scope, id: row.id, expectedRevision: row.revision });
    return status(input);
  }
  async function open(input: { workspaceId: string; principalId: string; protocol: unknown; providerId: unknown; baseUrl: unknown }) {
    const scope = identity(input);
    const baseUrl = endpoint(input.protocol, input.providerId, input.baseUrl);
    if (!baseUrl) return null;
    const row = await repo.findOne(scope);
    if (!row || typeof row.provider !== 'string' || row.meta.protocol !== input.protocol ||
      row.provider !== input.providerId || row.meta.baseUrl !== baseUrl) return null;
    try {
      await checkKeyFile();
      const opened = await vault.get({ ...scope, id: row.id }, { provider: row.provider });
      const apiKey = opened?.payload?.apiKey;
      if (typeof apiKey !== 'string' || !apiKey || opened?.summary.meta.baseUrl !== baseUrl) return null;
      return { apiKey, baseUrl };
    } catch {
      return null;
    }
  }
  return { status, save, disconnect, open };
}

export type ExecutionCredentials = ReturnType<typeof bindCredentials>;
