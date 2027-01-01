import type { ByokConfig, ExecutionConfig, ExecutionPort } from '@jini-ai/core/contracts/execution';
import type { ExecutionClient, Stored } from '@jenzi/ai-providers/react';
import { settingsPath } from '@jenzi/ai-providers';

export function createExecutionClient(browser: Pick<Window, 'fetch'>): ExecutionClient {
  async function request<T>(path: string, body?: object): Promise<T> {
    const response = await browser.fetch(path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);
    const value = await response.json();
    if (!response.ok) throw new Error(value.error ?? 'Could not load execution settings.');
    return value;
  }

  const url = '/api/ai-providers/';

  async function json<T>(path: string, method = 'GET', body?: object): Promise<T> {
    const response = await browser.fetch(url + path, { method, cache: 'no-store',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message ?? 'Provider request failed.');
    return result;
  }

  async function loadStoredCredential() {
    return (await json<{ data: Stored }>('credential')).data;
  }

  function probe<T>(path: string, config: ByokConfig): Promise<T> {
    const { protocol, providerId, baseUrl, model } = config;
    // Deliberately omit the draft value even for explicit Test connection.
    return json(path, 'POST', { protocol, providerId, baseUrl, model, useAdminStoredCredential: true });
  }

  const providerProbes: Pick<ExecutionPort, 'listModels' | 'testConnection'> = {
    async listModels(config) {
      const response = await probe<{ ok: boolean; models: string[]; message?: string }>('models', config);
      if (!response.ok) throw new Error(response.message ?? 'Could not discover models for this provider.');
      return response.models;
    },
    testConnection: config => probe('test-connection', config),
  };

  return {
    ...providerProbes,
    load: () => request<ExecutionConfig>(settingsPath),
    save: (next, previous) => request<string[]>(settingsPath, { next, previous }),
    loadStoredCredential,
    saveCredential: async input => (await json<{ data: Stored }>('credential', 'PUT', input)).data,
    disconnect: () => json('credential', 'DELETE'),
    inventory: (rescan, signal) => browser.fetch('/api/tools/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ tool: 'agent.inventory', input: { rescan } }), signal,
    }),
  };
}

export const executionClient = createExecutionClient(globalThis);
