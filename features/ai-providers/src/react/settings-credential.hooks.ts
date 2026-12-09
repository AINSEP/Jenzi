import { useMemo, useState } from 'react';
import type { ByokConfig, ExecutionConfig, ExecutionPort } from '@jini-ai/core/contracts/execution';
import { EXECUTION_NAMESPACE, hasTypedAdminKey } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { hasUsableKey, storedKeyBlocksProbe, storedKeyIsForOtherEndpoint } from '@jini-ai/admin/shell/lib/stored-credential-endpoint';
import { useExecutionCredential, type ExecutionCredentialEffects } from '@jini-ai/ui';
import { endpoint } from '../vendor.ts';

type Stored = { isSet: boolean; masked: string | null; baseUrl: string | null; protocol: string | null; providerId: string | null };
const url = '/api/ai-providers/';

async function json<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(url + path, { method, cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message ?? 'Provider request failed.');
  return result;
}

export async function loadStoredCredential() {
  return (await json<{ data: Stored }>('credential')).data;
}

function probe<T>(path: string, config: ByokConfig): Promise<T> {
  const { protocol, providerId, baseUrl, model } = config;
  // Deliberately omit the draft value even for explicit Test connection.
  return json(path, 'POST', { protocol, providerId, baseUrl, model, useAdminStoredCredential: true });
}

export const providerProbes: Pick<ExecutionPort, 'listModels' | 'testConnection'> = {
  async listModels(config) {
    const response = await probe<{ ok: boolean; models: string[]; message?: string }>('models', config);
    if (!response.ok) throw new Error(response.message ?? 'Could not discover models for this provider.');
    return response.models;
  },
  testConnection: config => probe('test-connection', config),
};

const effects: ExecutionCredentialEffects<Stored> = {
  namespace: EXECUTION_NAMESPACE,
  refreshPort: {
    publish: ({ namespaces }) => publishSettingsRefresh(namespaces),
    subscribe: ({ listener }) => subscribeToSettingsRefresh(listener),
  },
  readLegacyCredential: () => null, clearLegacyCredential: () => {},
  describeError: ({ error, fallback }) => error instanceof Error ? error.message : fallback,
  hasTypedKey: hasTypedAdminKey,
  hasUsableKey: ({ stored, baseUrl }) => hasUsableKey({ stored, baseUrl, apiKey: '' }),
  storedKeyIsForOtherEndpoint, storedKeyBlocksProbe,
  credentialHint: ({ stored, storedKeyIsForOtherEndpoint }) => !storedKeyIsForOtherEndpoint && stored?.isSet ? stored.masked ?? undefined : undefined,
};

export function useSettingsCredential(config: ExecutionConfig, onChange: (next: ExecutionConfig) => void) {
  const [draft, setDraft] = useState<{ providerId: string | null; key: string }>();
  const [disconnect, setDisconnect] = useState({ busy: false, error: '' });
  const { protocol, providerId, baseUrl } = config.byok;
  const current = { ...config, byok: { ...config.byok, apiKey: draft?.providerId === providerId ? draft.key : '' } };
  function change(next: ExecutionConfig) {
    setDraft({ providerId: next.byok.providerId, key: next.byok.apiKey });
    const { apiKey: _key, savedByProviderId: _saved, ...publicByok } = next.byok;
    // Do not write a URL typed into the vendor-fixed form. Allow the operator to return to the
    // committed preset with the known-good URL rather than persisting a mismatched selection.
    if (!endpoint(publicByok.protocol, publicByok.providerId, publicByok.baseUrl)) return;
    const nextByok = { ...publicByok, apiKey: '' };
    if (next.mode !== config.mode || next.localCli !== config.localCli || nextByok.model !== config.byok.model ||
      nextByok.providerId !== providerId || nextByok.maxTokens !== config.byok.maxTokens) {
      onChange({ ...next, byok: nextByok });
    }
  }
  const port = useMemo(() => ({
    loadAdminExecutionCredential: loadStoredCredential,
    async saveAdminExecutionCredential({ patch }: { patch: { apiKey?: string } }) {
      return (await json<{ data: Stored }>('credential', 'PUT', { apiKey: patch.apiKey, protocol, providerId, baseUrl })).data;
    },
  }), [protocol, providerId, baseUrl]);
  const credential = useExecutionCredential({
    byok: current.byok, onByokChange: byok => change({ ...config, byok }), port, effects,
  });
  const connected = credential.stored?.isSet === true && credential.stored.providerId === providerId &&
    credential.stored.protocol === protocol && credential.stored.baseUrl === baseUrl;
  async function remove() {
    setDisconnect({ busy: true, error: '' });
    try {
      await json('credential', 'DELETE');
      publishSettingsRefresh([EXECUTION_NAMESPACE]);
      setDisconnect({ busy: false, error: '' });
    } catch (error) {
      setDisconnect({ busy: false, error: error instanceof Error ? error.message : 'Could not disconnect the provider.' });
    }
  }
  return { config: current, change, credential, connected, disconnect, remove };
}
