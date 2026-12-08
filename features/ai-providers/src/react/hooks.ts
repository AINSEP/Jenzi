import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ByokConfig, ExecutionConfig, ExecutionPort } from '@jini-ai/core/contracts/execution';
import { EXECUTION_NAMESPACE, reconcileExecutionConfigRefresh } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { useSettingsSlice, type SettingsSliceRefreshPort } from '@jini-ai/ui/panel-kit';
import { defaultExecution, settingsPath } from '../config.ts';
import { providerProbes } from './settings-credential.hooks.ts';

export { defaultExecution };

const refreshPort: SettingsSliceRefreshPort = {
  publish: ({ namespaces }) => publishSettingsRefresh(namespaces),
  subscribe: ({ listener }) => subscribeToSettingsRefresh(listener),
};

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? 'Could not load execution settings.');
  return value;
}

// Project only non-secret fields across the autosave boundary.
function nonSecret(config: ExecutionConfig) {
  const { providerId, protocol, baseUrl, model, maxTokens } = config.byok;
  const { agentId, modelByAgentId, reasoningByAgentId } = config.localCli;
  return { mode: config.mode, byok: { providerId, protocol, baseUrl, model, maxTokens, apiKey: '' },
    localCli: { agentId, modelByAgentId, reasoningByAgentId } };
}

export function useExecutionSettings() {
  return useSettingsSlice({
    defaultValue: defaultExecution,
    load: () => request<ExecutionConfig>(settingsPath),
    async save({ next, previous }) {
      return request<string[]>(settingsPath, { next: nonSecret(next), previous: nonSecret(previous) });
    },
    namespaces: [EXECUTION_NAMESPACE], refreshPort,
    reconcileRefresh: reconcileExecutionConfigRefresh,
  });
}

type ListModels = NonNullable<ExecutionPort['listModels']>;

export function useByokModelDiscovery(config: ExecutionConfig, change: (next: ExecutionConfig) => void, canDiscover: boolean) {
  const { mode, byok: { providerId, protocol, baseUrl } } = config;
  const active = useRef<{ listModels: ListModels; config: ExecutionConfig; change: typeof change } | null>(null);
  const listModels = useMemo(() => {
    const load = providerProbes.listModels;
    if (!canDiscover || mode !== 'byok' || !load) return;
    let latestRequest = 0;
    return async function discover(request: ByokConfig) {
      const ticket = ++latestRequest;
      const models = await load(request);
      const current = active.current;
      // The owner may select a model or change providers while live discovery is in flight.
      if (current?.listModels === discover && ticket === latestRequest && models[0] &&
          request.providerId === providerId && request.protocol === protocol && request.baseUrl === baseUrl &&
          !current.config.byok.model.trim()) {
        current.change({ ...current.config, byok: { ...current.config.byok, model: models[0] } });
      }
      return models;
    };
  }, [canDiscover, mode, providerId, protocol, baseUrl]);
  useLayoutEffect(() => {
    active.current = listModels ? { listModels, config, change } : null;
    return () => { active.current = null; };
  }, [listModels, config, change]);
  return listModels;
}

type Inventory = { id: string; name: string; available: boolean; needsSetup?: boolean;
  authStatus?: 'ok' | 'missing' | 'unknown'; models?: { id: string; label: string }[] };

export function bindExecutionPort(list: (rescan: boolean) => Promise<Inventory[]>): ExecutionPort {
  const detect = async (rescan: boolean) => (await list(rescan)).map(row => ({
    ...row, label: row.name, installed: row.available,
  }));
  return {
    detectLocalAgents: () => detect(false), rescanLocalAgents: () => detect(true),
    testConnection: async () => ({ ok: false, message: 'No hosted credential is connected.' }),
  };
}
