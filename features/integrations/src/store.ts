import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { redactSecrets, ToolInputError } from '@jini-ai/core';
import { McpAuthFailedError } from '@jini-ai/mcp/federation';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { ExternalMcpServerRepoPort, SaveExternalMcpServerInput } from '@jini-ai/core/contracts/hosted-mcp';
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
import { integrationsSchema, migrateIntegrationsSchema, pluginMcpDismissalSchema } from './schema.ts';
import { isLanHttpUrl, lanHttpUrlProblem } from './lan-http.ts';
import { mcpHttpSession } from './mcp-http-session.ts';
import { createMcpSignIn, mcpSignInPath, type McpSignInLink } from './sign-in.ts';
import { integrationsWorkspaceId } from './scope.ts';

export { integrationsWorkspaceId } from './scope.ts';
export const integrationsClock = { nowMs: Date.now };
const settingsLink = 'Add-ons → Connectors';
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
  // Jini asks only for credential-free http, both when a server is saved and when it is used.
  allowLanHttp: isLanHttpUrl,
};

export class McpEndpointUnavailable extends ToolInputError {
  constructor() { super({ message: 'Could not reach the MCP server. Check the URL and that the server is running.' }); }
}
/** The server answered 401, so the connection is saved as one that signs in. */
class McpSignInRequired extends Error {}

function openRepository(dataDir: string, testOrigin: string | undefined,
  trackClient: (client: HttpClientPort) => HttpClientPort) {
  const connect = mcpHttpSession(testOrigin, { trackClient });
  const pluginConnect = mcpHttpSession(undefined, { plugin: true, trackClient });
  async function verify(url: string | null, pluginId?: string | null) {
    if (!url) throw new ExternalMcpValidationError('Enter the MCP server URL.', 'url');
    try {
      // Use Jini's guarded session with no forwarded headers, tokens or tool calls.
      const session = await (pluginId ? pluginConnect : connect)({ spec: { url, headers: {} }, requestTimeoutMs: 5000 });
      try { await session.listTools(); } finally { await session.close({}); }
    } catch (error) { throw error instanceof McpAuthFailedError ? new McpSignInRequired() : new McpEndpointUnavailable(); }
  }
  // These are the last ports before Jini's conditional write. By here Jini
  // has checked the ID, URL, credentials, grants and expected record version.
  function wasPluginMcpDismissed({ workspaceId, serverId }: { workspaceId: string; serverId: string }, pluginId: string) {
    return Boolean(db.prepare('SELECT 1 FROM plugin_mcp_dismissals WHERE workspace_id = ? AND server_id = ? AND plugin_id = ?')
      .get(workspaceId, serverId, pluginId));
  }
  class CheckedRoster extends SqlExternalMcpServerRepo {
    override async insert(input: Parameters<SqlExternalMcpServerRepo['insert']>[0]) {
      // A sign-in server cannot be checked before the owner has signed in.
      if (input.record.authMode !== 'oauth' && (!input.record.provisionedByPluginId || input.record.enabled)) {
        await verify(input.record.url, input.record.provisionedByPluginId);
      }
      if (input.record.provisionedByPluginId && wasPluginMcpDismissed(input.record, input.record.provisionedByPluginId)) return false;
      return super.insert(input);
    }
    override async updateIfVersion(input: Parameters<SqlExternalMcpServerRepo['updateIfVersion']>[0]) {
      const current = await this.findByServerId(input.record);
      if (current?.version !== input.expectedVersion) return false;
      // Revocation, especially switching off a broken server, must still work offline.
      if (input.record.authMode !== 'oauth' && (current.url !== input.record.url || (!current.enabled && input.record.enabled))) {
        await verify(input.record.url, input.record.provisionedByPluginId);
      }
      return super.updateIfVersion(input);
    }
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const name = join(dataDir, 'integrations.sqlite');
  const db = new DatabaseSync(name);
  try {
    chmodSync(name, 0o600);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    db.exec(integrationsSchema);
    migrateIntegrationsSchema(db);
    db.exec(pluginMcpDismissalSchema);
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
  const repo: ExternalMcpServerRepoPort = new CheckedRoster({ kernel, vaultRepo,
    tables: { servers: 'external_mcp_servers', vault: 'secrets_vault' }, vaultErrors: ports.vaultErrors });
  return { repo, wasPluginMcpDismissed, close: () => db.close() };
}

export function openIntegrationsStore(dataDir: string, testOrigin?: string,
  trackClient: (client: HttpClientPort) => HttpClientPort = client => client,
  { signInLink = ({ callbackUrl, workspaceId, serverId }) => new URL(mcpSignInPath({ workspaceId, serverId }), callbackUrl).href,
    onConnected = () => {} }: { signInLink?: McpSignInLink; onConnected?: () => void | Promise<void> } = {}) {
  const { repo, wasPluginMcpDismissed, close } = openRepository(dataDir, testOrigin, trackClient);
  const keyring = new EnvOrFileKeyring({ env: { read: ({ name }) => process.env[name] }, envVarName: 'JENZI_INTEGRATIONS_KEY',
    keyFilePath: join(dataDir, '.jenzi-integrations-key'), hkdfSalt: 'jenzi-integrations-v1',
    allowFileFallback: true, allowFileAutoGenerate: true });
  const sealer = new AesGcmSecretSealer({ keyring });
  const deps = { ...ports, repo, keyring, sealer, clock: integrationsClock };
  const signIn = createMcpSignIn({ repo, sealer, keyring, storePorts: ports, clock: integrationsClock, testOrigin, trackClient, signInLink, onConnected });
  return {
    repo, wasPluginMcpDismissed, close, keyring, sealer, trackClient, signIn, assertFreeField: ports.assertFreeField,
    list: ({ workspaceId }: { workspaceId: string }) => listExternalMcpServerViews({ workspaceId, deps }),
    configs: () => readEnabledExternalMcpConfigs({ workspaceId: integrationsWorkspaceId, deps: { ...deps, oauth: signIn.tokenResolver } }),
    delete: (input: { serverId: string; workspaceId: string }) => deleteExternalMcpServer({ repo }, input),
    async save(input: SaveExternalMcpServerInput) {
      if (input.transport !== 'streamable_http') throw new ExternalMcpValidationError('Enter a remote MCP server URL.', 'transport');
      if ((input.authMode !== undefined && input.authMode !== 'none' && input.authMode !== 'oauth') || input.env !== undefined ||
          input.accessToken !== undefined || input.accessTokenEnvName !== undefined) {
        throw new ExternalMcpValidationError('Connect without a key, or sign in with the server. Pasted keys are not supported.', 'authMode');
      }
      try {
        // A new server starts without sign-in; an edit that names no mode keeps the saved one.
        const existing = await repo.findByServerId({ workspaceId: input.workspaceId, serverId: input.serverId });
        // Jini's tool picker keeps write '*' after an untick, and Jini's own save check refuses that pair. Writes
        // never reach past the allowed list, so name the allowed tools instead.
        // jini-first: glue — until Jini's picker or save check accepts the pair.
        const { allowedToolNames: allowed } = input;
        const wanted = input.writeAllowedToolNames?.trim() === '*' && allowed !== undefined && allowed.trim() !== '*'
          ? { ...input, writeAllowedToolNames: allowed } : input;
        const next = input.authMode !== undefined || existing ? wanted : { ...wanted, authMode: 'none' };
        try { return await saveExternalMcpServer(deps, next); }
        catch (error) {
          if (!(error instanceof McpSignInRequired)) throw error;
          return await saveExternalMcpServer(deps, { ...wanted, authMode: 'oauth' });
        }
      }
      catch (error) {
        const lanProblem = error instanceof ExternalMcpValidationError && error.field === 'url'
          ? lanHttpUrlProblem({ url: input.url ?? '' }) : undefined;
        if (lanProblem) throw new ExternalMcpValidationError(lanProblem, 'url');
        if (error instanceof ExternalMcpValidationError && error.field === 'id') {
          throw new ExternalMcpValidationError('Use 1 to 40 lowercase letters, numbers or hyphens for the ID. Start with a letter or number.', 'id');
        }
        throw error;
      }
    },
  };
}
