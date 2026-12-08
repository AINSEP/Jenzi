import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { redactSecrets } from '@jini-ai/core';
import type { SaveExternalMcpServerInput } from '@jini-ai/core/contracts/hosted-mcp';
import type { SqliteClient } from '@jini-ai/core/contracts/storage';
import { VaultError, type VaultMeta } from '@jini-ai/core/contracts/vault';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';
import { SqlSecretsVaultRepo, type SecretsVaultDatabase } from '@jini-ai/db/secrets-vault';
import { SqlExternalMcpServerRepo } from '@jini-ai/mcp/federation/hosted/external-mcp-repo';
import {
  deleteExternalMcpServer, ExternalMcpValidationError, listExternalMcpServerViews,
  readEnabledExternalMcpConfigs, saveExternalMcpServer, type HostedMcpStorePorts,
} from '@jini-ai/mcp/federation/hosted';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { createVaultMetaParsers, InMemoryVaultRepo, SecretsVaultService } from '@jini-ai/platform/secrets/credential-sets';
import {
  assertCredentialFreeField, assertCredentialToken, CREDENTIAL_MESSAGES, CREDENTIAL_TOKEN_LIMIT,
  CredentialInputError, credentialTokenHint, normalizeCredentialToken,
} from '@jini-ai/platform/secrets/credential-token';
import { integrationsSchema } from './schema.ts';
import { integrationsWorkspaceId } from './scope.ts';

export { integrationsWorkspaceId } from './scope.ts';
export const integrationsClock = { nowMs: Date.now };
const settingsLink = 'Add-ons → Integrations';
const ports: HostedMcpStorePorts = {
  vault: { createService: deps => new SecretsVaultService(deps), createMemoryRepo: () => new InMemoryVaultRepo({}) },
  vaultErrors: { create: ({ code }) => new VaultError({ code }) },
  metaParsers: ({ validateMeta }) => createVaultMetaParsers({}, { parsers: {
    'mcp-env': ({ meta }) => validateMeta({ kind: 'mcp-env', meta: meta as VaultMeta }),
    'mcp-auth': ({ meta }) => validateMeta({ kind: 'mcp-auth', meta: meta as VaultMeta }),
  } }),
  assertFreeField: input => assertCredentialFreeField({ ...input,
    containsSecret: ({ text }) => redactSecrets({ input: text }, { redactPii: false }) !== text }),
  credential: { normalize: normalizeCredentialToken, assert: assertCredentialToken, hint: credentialTokenHint,
    messages: CREDENTIAL_MESSAGES, limit: CREDENTIAL_TOKEN_LIMIT, InputError: CredentialInputError },
  settingsLink, reauthRequiredCode: 'EXTERNAL_MCP_REAUTH_REQUIRED',
};

function openRepository(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const name = join(dataDir, 'integrations.sqlite');
  const db = new DatabaseSync(name);
  try {
    chmodSync(name, 0o600);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    db.exec(integrationsSchema);
  } catch (error) {
    db.close();
    throw error;
  }
  // Same Node SQLite driver projection as shell/server/chat-history.ts.
  const client: SqliteClient = {
    name, memory: false,
    get inTransaction() { return db.isTransaction; },
    exec: sql => db.exec(sql),
    pragma: sql => db.exec('PRAGMA ' + sql),
    close: () => db.close(),
    backup: file => backup(db, file),
    prepare(sql) {
      const stmt = db.prepare(sql);
      const bind = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as SQLInputValue[];
      return { reader: stmt.columns().length > 0, all: (...args) => stmt.all(...bind(args)),
        run: (...args) => stmt.run(...bind(args)), iterate: (...args) => stmt.iterate(...bind(args)) };
    },
  };
  const kernel = sqliteKernel<unknown>({ source: client });
  const vaultRepo = new SqlSecretsVaultRepo({
    kernel: kernel as unknown as ReturnType<typeof sqliteKernel<SecretsVaultDatabase>>,
  });
  return { repo: new SqlExternalMcpServerRepo({ kernel, vaultRepo,
    tables: { servers: 'external_mcp_servers', vault: 'secrets_vault' }, vaultErrors: ports.vaultErrors }),
    close: () => db.close() };
}

export function openIntegrationsStore(dataDir: string) {
  const { repo, close } = openRepository(dataDir);
  const keyring = new EnvOrFileKeyring({ env: { read: ({ name }) => process.env[name] }, envVarName: 'JENZI_INTEGRATIONS_KEY',
    keyFilePath: join(dataDir, '.jenzi-integrations-key'), hkdfSalt: 'jenzi-integrations-v1',
    allowFileFallback: true, allowFileAutoGenerate: true });
  const sealer = new AesGcmSecretSealer({ keyring });
  const deps = { ...ports, repo, keyring, sealer, clock: integrationsClock };
  return {
    repo, close, keyring, sealer, assertFreeField: ports.assertFreeField,
    list: ({ workspaceId }: { workspaceId: string }) => listExternalMcpServerViews({ workspaceId, deps }),
    configs: () => readEnabledExternalMcpConfigs({ workspaceId: integrationsWorkspaceId, deps }),
    delete: (input: { serverId: string; workspaceId: string }) => deleteExternalMcpServer({ repo }, input),
    save(input: SaveExternalMcpServerInput) {
      if (input.transport !== 'streamable_http') throw new ExternalMcpValidationError('Enter a remote MCP server URL.', 'transport');
      if ((input.authMode !== undefined && input.authMode !== 'none') || input.env !== undefined ||
          input.accessToken !== undefined || input.accessTokenEnvName !== undefined || input.oauth !== undefined) {
        throw new ExternalMcpValidationError('This version supports servers that do not require sign-in.', 'authMode');
      }
      return saveExternalMcpServer(deps, { ...input, authMode: 'none' });
    },
  };
}
