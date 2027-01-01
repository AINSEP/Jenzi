import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';
import { createExecutionSettingsLedger, EXECUTION_NAMESPACE } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { CHAT_DISPLAY_NAMESPACE } from '@jini-ai/admin/shell/components/AssistantDock/chat-display-preferences';
import { DEFAULT_ASSISTANT_RUNTIME_PREFERENCES, PREFER_SUBAGENTS_KEY } from '@jini-ai/admin/shell/components/AssistantDock/assistant-runtime-preferences';
import type { Principal } from '@jini-ai/core';
import { ensureChatExecutionPickSettings } from '@jini-ai/cms/settings/site/chat-execution-write';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import type { JsonValue } from '@jini-ai/core/primitives';
import type { NativeSqliteObservability, SqliteClient } from '@jini-ai/core/contracts/storage';
import { AGENT_BEHAVIOR_NAMESPACE, AGENT_BEHAVIOR_SWITCHES, readAgentBehaviorSettings,
  buildSettingsRegistrations, ensureSettingDefinitions, getEffective, getSettingsAgentToolCatalog, retypeDefinition, SCOPE_BIT, set,
  type SettingDefinitionSpec, type SettingsToolDeps, type SettingsWriteServiceDeps } from '@jini-ai/core/settings';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';
import { SqlSettingsRepo } from '@jini-ai/db/settings';
import { bindCredentials, ensureCredentialSchema, workspaceId } from './credentials.ts';
import type { SecretsVaultDatabase } from '@jini-ai/db/secrets-vault';
import { defaultExecution, defaultProviderId, settingsPath } from './config.ts';
import { presets } from './vendor.ts';

export { settingsPath };

const executionToolIds = new Set(['settings_set_value', 'settings_list_definitions', 'settings_get_effective']);
export const executionToolCatalog = getSettingsAgentToolCatalog().filter(({ name }) => executionToolIds.has(name))
  .map(tool => tool.name === 'settings_set_value' ? { ...tool,
    inputExample: { namespace: EXECUTION_NAMESPACE, key: 'mode', scope: 'workspace', value: 'local-cli' },
  } : tool);
const agentBehaviorDefinitions = AGENT_BEHAVIOR_SWITCHES
  .filter(({ key }) => ['askBeforeBrowserPosting', 'allowBuiltInTools', 'allowDesktopControl', 'reuseExistingItem'].includes(key))
  .map(({ key }): SettingDefinitionSpec => ({
    key, schema: { type: 'boolean' }, defaultValue: true, scopes: SCOPE_BIT.user,
  }));
const chatBehaviorNamespace = 'core.chat';
// Agent permissions start on: the assistant has the same access as the owner's own CLI.
const permissions = LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities;
const chatBehaviorDefaults: Record<'alwaysOn' | 'historyCompaction' | 'stopOnExit' | 'allowDeleteWithoutApproval'
  | keyof typeof permissions, boolean> =
  { alwaysOn: true, historyCompaction: true, stopOnExit: false, allowDeleteWithoutApproval: false, ...permissions };
type ChatBehaviorKey = keyof typeof chatBehaviorDefaults;
const chatBehaviorKeys = Object.keys(chatBehaviorDefaults) as ChatBehaviorKey[];
const chatBehaviorDefinitions = chatBehaviorKeys.map((key): SettingDefinitionSpec => ({
  key, schema: { type: 'boolean' }, defaultValue: chatBehaviorDefaults[key], scopes: SCOPE_BIT.user,
}));
// Everything except where the saved API key is sent (and the key itself).
const agentEditableKeys = new Set(['mode', 'localCli.agentId', 'localCli.model', 'localCli.reasoning', 'byok.model', 'byok.maxTokens']);
type ConfirmExecutionSetting = NonNullable<SettingsToolDeps['confirmWrite']>;

const providerDefinitions = [
  { key: 'byok.protocol', schema: { type: 'enum', values: [...new Set<string>(presets.map(preset => preset.protocol))] },
    defaultValue: defaultExecution.byok.protocol },
  { key: 'byok.providerId', schema: { type: 'enum', values: presets.map(preset => preset.id) },
    defaultValue: defaultProviderId },
] as const satisfies readonly SettingDefinitionSpec[];
const definitions: readonly SettingDefinitionSpec[] = [
  { key: 'mode', schema: { type: 'enum', values: ['local-cli', 'byok'] }, defaultValue: defaultExecution.mode },
  ...providerDefinitions,
  { key: 'byok.baseUrl', schema: { type: 'string' }, defaultValue: defaultExecution.byok.baseUrl },
  { key: 'byok.model', schema: { type: 'string' }, defaultValue: '' },
  { key: 'byok.maxTokens', schema: { type: 'number' }, defaultValue: 0 },
  { key: 'localCli.agentId', schema: { type: 'string' }, defaultValue: '', scopes: SCOPE_BIT.user },
  { key: 'localCli.model', schema: { type: 'string' }, defaultValue: '', scopes: SCOPE_BIT.user },
  { key: 'localCli.reasoning', schema: { type: 'string' }, defaultValue: '', scopes: SCOPE_BIT.user },
];

// Every CLI's model and effort. Jini registers these two maps; only the owner's picker writes them.
const pickMapKeys = ['localCli.modelByAgentId', 'localCli.reasoningByAgentId'];
const ledgerKeys = [...definitions.map(({ key }) => key), ...pickMapKeys];

// ensureSettingDefinitions reconciles defaults and scopes only. An identity upgrade is total
// when every previously allowed value remains valid, including an owner's explicit selection.
async function expandProviderChoices(deps: SettingsWriteServiceDeps, callerPrincipalId: string) {
  for (const { key, schema, defaultValue } of providerDefinitions) {
    const slot = { namespace: EXECUTION_NAMESPACE, key, workspaceId: null };
    const current = await deps.repo.findActiveDefinition(slot);
    if (!current || current.ownerKind !== 'core' || current.status !== 'active' || current.schema.type !== 'enum'
      || current.schema.nullable || !current.schema.values.every(value => schema.values.includes(value))) {
      throw new Error('Cannot safely update the saved provider choices.');
    }
    if (current.schema.values.length === schema.values.length) continue;
    await retypeDefinition({ deps, input: { ...slot, schema, defaultValue, coercionTag: 'identity',
      callerPrincipalId, authWorkspaceId: workspaceId } });
  }
}

// The old picker wrote only changed fields. Capture the former engine before Jini resets its
// default, but only for an explicit model or effort that would otherwise lose its owner.
async function preserveInheritedSelection(deps: SettingsWriteServiceDeps, principalId: string) {
  const namespace = EXECUTION_NAMESPACE;
  const key = 'localCli.agentId';
  const previous = await deps.repo.findActiveDefinition({ namespace, key, workspaceId: null });
  if (previous?.ownerKind !== 'core' || previous.status !== 'active' ||
    typeof previous.defaultValue !== 'string' || !previous.defaultValue.trim()) return;
  const scopeContext = { workspaceId, principalId };
  const effective = (field: string) => getEffective({ deps, namespace, key: field, scopeContext });
  if ((await effective(key))?.sourceLayer !== 'default') return;
  const choices = await Promise.all([effective('localCli.model'), effective('localCli.reasoning')]);
  if (!choices.some(row => row && row.sourceLayer !== 'default' && typeof row.value === 'string' && row.value.trim())) return;
  await set({ deps, input: { namespace, key, scope: 'user', value: previous.defaultValue,
    workspaceId, principalId, callerPrincipalId: principalId } });
}

export async function openExecutionSettings(dataDir: string, operator: Principal,
  reporter?: Pick<ErrorReporter, 'record'>, observability?: NativeSqliteObservability) {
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
    ensureCredentialSchema(db);
    // Both adapters borrow one kernel so their transactions share one connection owner.
    const kernel = sqliteKernel<SecretsVaultDatabase>({ source: client }, { observability, tables: [
      'setting_definitions', 'setting_revisions', 'setting_values_global', 'setting_values_user', 'setting_values_workspace', 'secrets_vault',
    ] });
    const credentials = bindCredentials(dataDir, kernel, operator.id, reporter);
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
    await preserveInheritedSelection(deps, operator.id);
    await ensureSettingDefinitions({ settingsRepo: repo, clock, ids, principals }, {
      namespace: EXECUTION_NAMESPACE, definitions, systemPrincipalId: operator.id,
    });
    await ensureSettingDefinitions({ settingsRepo: repo, clock, ids, principals }, {
      namespace: CHAT_DISPLAY_NAMESPACE, systemPrincipalId: operator.id,
      definitions: [{ key: PREFER_SUBAGENTS_KEY, schema: { type: 'boolean' },
        defaultValue: DEFAULT_ASSISTANT_RUNTIME_PREFERENCES.preferSubagents, scopes: SCOPE_BIT.user }],
    });
    await ensureChatExecutionPickSettings(
      { settingsRepo: repo, clock, ids, principals, ensureSettingDefinitions }, { systemPrincipalId: operator.id });
    await expandProviderChoices(deps, operator.id);
    await ensureSettingDefinitions({ settingsRepo: repo, clock, ids, principals }, {
      namespace: chatBehaviorNamespace, definitions: chatBehaviorDefinitions, systemPrincipalId: operator.id,
    });
    await ensureSettingDefinitions({ settingsRepo: repo, clock, ids, principals }, {
      namespace: AGENT_BEHAVIOR_NAMESPACE, definitions: agentBehaviorDefinitions, systemPrincipalId: operator.id,
    });
    const chatBehavior = {
      async readAgentBehavior() {
        // Jini's defaults for the switches Jenzi does not offer.
        const behavior = await readAgentBehaviorSettings({ repo, scopeContext: owner });
        const deletion = await getEffective({ deps, namespace: chatBehaviorNamespace,
          key: 'allowDeleteWithoutApproval', scopeContext: owner });
        return { ...behavior, allowDeleteWithoutApproval: deletion?.value === true };
      },
      isKey: (key: unknown): key is ChatBehaviorKey => chatBehaviorKeys.some(known => known === key),
      async get() {
        const values = await Promise.all(chatBehaviorKeys.map(async key => {
          const row = await getEffective({ deps, namespace: chatBehaviorNamespace, key, scopeContext: owner });
          return [key, row?.value === true] as const;
        }));
        return Object.fromEntries(values) as typeof chatBehaviorDefaults;
      },
      async set(key: ChatBehaviorKey, value: boolean) {
        await set({ deps, input: { namespace: chatBehaviorNamespace, key, scope: 'user',
          value, ...owner, callerPrincipalId: operator.id } });
        return chatBehavior.get();
      },
    };
    const ledger = createExecutionSettingsLedger({
      defaults: defaultExecution,
      isUnregisteredNamespace: () => false,
      reportRestoreFailure: ({ error }) => { reporter?.record({ error: error as Error, step: 'Restore execution settings', operation: 'jenzi.settings' }); },
      port: {
        getSettingsEffective: ({ namespace }) => Promise.all(ledgerKeys.map(async key => ({
          key, value: (await getEffective({ deps, namespace, key, scopeContext: owner }))?.value,
        }))),
        setSetting: ({ namespace, key, scope, valueJson }) => set({ deps, input: {
          namespace, key, scope, value: valueJson as JsonValue, workspaceId,
          principalId: scope === 'user' ? operator.id : undefined, callerPrincipalId: operator.id,
          skipTransaction: true,
        } }),
      },
    });
    const coordinate = { namespace: CHAT_DISPLAY_NAMESPACE, key: PREFER_SUBAGENTS_KEY };
    const readMultiAgent = () => getEffective({ deps, ...coordinate, scopeContext: owner });
    const multiAgentValue = (row: Awaited<ReturnType<typeof readMultiAgent>>) =>
      row?.value === true;
    async function multiAgentPreference(write?: { value: boolean; migrate?: boolean }) {
      if (!write) return multiAgentValue(await readMultiAgent());
      return repo.transaction(async () => {
        // A simultaneous import or assistant write must win over a stale browser copy.
        if (write.migrate) {
          const current = await readMultiAgent();
          if (current && current.sourceLayer !== 'default') return multiAgentValue(current);
        }
        await set({ deps, input: { ...coordinate, ...owner, scope: 'user', value: write.value,
          callerPrincipalId: operator.id, skipTransaction: true } });
        return write.value;
      });
    }
    return {
      credentials, chatBehavior, multiAgentPreference,
      load: () => ledger.loadExecutionConfig({}),
      toolRegistrations(confirmWrite: ConfirmExecutionSetting) {
        const ready = Promise.resolve();
        return buildSettingsRegistrations({
          authorize: deps.authorize, workspaceId, clock, idGen: ids,
          settingsReady: ready, settingsUiTabsReady: ready, settingsRepo: repo, principalRepo: principals,
          confirmationSettings: [{ namespace: EXECUTION_NAMESPACE, reason: 'Changes the runtime or model used for the next Jenzi turn.' },
            // Turning this on lets deletes run when no card can be shown, so it is delete consent.
            { namespace: chatBehaviorNamespace, key: 'allowDeleteWithoutApproval',
              reason: 'Changes whether the assistant can delete without asking.' },
            // Jenzi's confirmWrite shows a card only when one of these goes from off to on.
            ...Object.keys(permissions).map(key => ({ namespace: chatBehaviorNamespace, key,
              reason: 'Changes what the assistant can do on this computer.' }))],
          extraDeniedSettings: [...ledgerKeys, 'byok.apiKey'].filter(key => !agentEditableKeys.has(key))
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
