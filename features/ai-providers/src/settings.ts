import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createExecutionSettingsLedger, EXECUTION_NAMESPACE } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import type { Principal } from '@jini-ai/core';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import type { JsonValue } from '@jini-ai/core/primitives';
import type { SqliteClient } from '@jini-ai/core/contracts/storage';
import { buildSettingsRegistrations, ensureSettingDefinitions, getEffective, getSettingsAgentToolCatalog, SCOPE_BIT, set,
  type SettingDefinitionSpec, type SettingsToolDeps } from '@jini-ai/core/settings';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';
import { SqlSettingsRepo } from '@jini-ai/db/settings';
import { bindCredentials, credentialSchema, workspaceId } from './credentials.ts';
import type { SecretsVaultDatabase } from '@jini-ai/db/secrets-vault';
import { defaultExecution, settingsPath } from './config.ts';

export { settingsPath };

const executionToolIds = new Set(['settings_set_value', 'settings_list_definitions', 'settings_get_effective']);
export const executionToolCatalog = getSettingsAgentToolCatalog().filter(({ name }) => executionToolIds.has(name))
  .map(tool => tool.name === 'settings_set_value' ? { ...tool,
    inputExample: { namespace: EXECUTION_NAMESPACE, key: 'mode', scope: 'workspace', value: 'local-cli' },
  } : tool);
const agentEditableKeys = new Set(['mode', 'localCli.model', 'byok.model']);
type ConfirmExecutionSetting = NonNullable<SettingsToolDeps['confirmWrite']>;

const definitions: readonly SettingDefinitionSpec[] = [
  { key: 'mode', schema: { type: 'enum', values: ['local-cli', 'byok'] }, defaultValue: defaultExecution.mode },
  { key: 'byok.protocol', schema: { type: 'enum', values: ['anthropic', 'openai'] }, defaultValue: defaultExecution.byok.protocol },
  { key: 'byok.providerId', schema: { type: 'enum', values: ['anthropic', 'openai'] }, defaultValue: 'anthropic' },
  { key: 'byok.baseUrl', schema: { type: 'string' }, defaultValue: defaultExecution.byok.baseUrl },
  { key: 'byok.model', schema: { type: 'string' }, defaultValue: '' },
  { key: 'byok.maxTokens', schema: { type: 'number' }, defaultValue: 0 },
  { key: 'localCli.agentId', schema: { type: 'string' }, defaultValue: 'claude', scopes: SCOPE_BIT.user },
  { key: 'localCli.model', schema: { type: 'string' }, defaultValue: '', scopes: SCOPE_BIT.user },
  { key: 'localCli.reasoning', schema: { type: 'string' }, defaultValue: '', scopes: SCOPE_BIT.user },
];

export async function openExecutionSettings(dataDir: string, operator: Principal) {
  mkdirSync(dataDir, { mode: 0o700, recursive: true });
  const name = join(dataDir, 'execution-settings.sqlite');
  const db = new DatabaseSync(name);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');
    db.exec(readFileSync(new URL('./settings-schema.sql', import.meta.url), 'utf8'));
    // Same Node/Electron SQLite port as the Jenzi chat-history store.
    const client: SqliteClient = {
      name, memory: false, get inTransaction() { return db.isTransaction; },
      exec: sql => db.exec(sql), pragma: sql => db.exec('PRAGMA ' + sql),
      close: () => db.close(), backup: file => backup(db, file),
      prepare(sql) {
        const stmt = db.prepare(sql);
        const bind = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as SQLInputValue[];
        return {
          reader: stmt.columns().length > 0,
          all: (...params) => stmt.all(...bind(params)),
          run: (...params) => stmt.run(...bind(params)),
          iterate: (...params) => stmt.iterate(...bind(params)),
        };
      },
    };
    db.exec(credentialSchema());
    // Both adapters borrow one kernel so their transactions share one connection owner.
    const kernel = sqliteKernel<SecretsVaultDatabase>({ source: client });
    const credentials = bindCredentials(dataDir, kernel, operator.id);
    const repo = new SqlSettingsRepo({ kernel: kernel as unknown as ConstructorParameters<typeof SqlSettingsRepo>[0]['kernel'], tables: {
      definitions: 'setting_definitions', valuesGlobal: 'setting_values_global',
      valuesWorkspace: 'setting_values_workspace', valuesUser: 'setting_values_user', revisions: 'setting_revisions',
    } });
    const owner = { workspaceId, principalId: operator.id };
    const isOwner = (target: typeof owner) => target.workspaceId === workspaceId && target.principalId === operator.id;
    const clock = { nowMs: Date.now };
    const ids = { newId: randomUUID };
    const principals = { async findActiveById({ id, workspaceId }: { id: string; workspaceId: string }) {
      return isOwner({ workspaceId, principalId: id }) ? operator : null;
    } };
    const deps = { repo, clock, ids, principals,
      authorize: async (target: typeof owner) => ({ allowed: isOwner(target), reason: 'Local owner profile only' }) };
    await ensureSettingDefinitions({ settingsRepo: repo, clock, ids, principals }, {
      namespace: EXECUTION_NAMESPACE, definitions, systemPrincipalId: operator.id,
    });
    const ledger = createExecutionSettingsLedger({
      defaults: defaultExecution,
      isUnregisteredNamespace: () => false,
      reportRestoreFailure: () => {},
      port: {
        getSettingsEffective: ({ namespace }) => Promise.all(definitions.map(async ({ key }) => ({
          key, value: (await getEffective({ deps, namespace, key, scopeContext: owner }))?.value,
        }))),
        setSetting: ({ namespace, key, scope, valueJson }) => set({ deps, input: {
          namespace, key, scope, value: valueJson as JsonValue, workspaceId,
          principalId: scope === 'user' ? operator.id : undefined, callerPrincipalId: operator.id,
          skipTransaction: true,
        } }),
      },
    });
    return {
      credentials,
      load: () => ledger.loadExecutionConfig({}),
      toolRegistrations(confirmWrite: ConfirmExecutionSetting) {
        const ready = Promise.resolve();
        return buildSettingsRegistrations({
          authorize: deps.authorize, workspaceId, clock, idGen: ids,
          settingsReady: ready, settingsUiTabsReady: ready, settingsRepo: repo, principalRepo: principals,
          confirmationSettings: [{ namespace: EXECUTION_NAMESPACE, reason: 'Changes the runtime or model used for the next Jenzi turn.' }],
          extraDeniedSettings: [...definitions.map(({ key }) => key), 'byok.apiKey'].filter(key => !agentEditableKeys.has(key))
            .map(key => ({ namespace: EXECUTION_NAMESPACE, key, reason: 'Only the owner can change this in AI agent Settings.' })),
          confirmWrite,
        }).filter(({ descriptor }) => executionToolIds.has(descriptor.id))
          .map(registration => ({ ...registration, descriptor: { ...registration.descriptor,
            inputExample: executionToolCatalog.find(({ name }) => name === registration.descriptor.id)?.inputExample,
          } }));
      },
      save(next: ExecutionConfig, previous: ExecutionConfig) {
        return repo.transaction(() => ledger.saveExecutionConfig({ next, previous }));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export type ExecutionSettings = Awaited<ReturnType<typeof openExecutionSettings>>;
