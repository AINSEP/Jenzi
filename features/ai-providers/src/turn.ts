import { createStoredExecutionCredentialPort } from '@jini-ai/agent-runtime/providers/credentials';
import { providerTurnAdapters, runProviderToolTurn, type ProviderToolResult, type ProviderToolTurnInput, type ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { redactSecrets } from '@jini-ai/core';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { workspaceId, type ExecutionCredentials } from './credentials.ts';
import { endpoint } from './vendor.ts';

export async function resolveTurnCredential(config: ExecutionConfig, principalId: string, credentials: ExecutionCredentials) {
  const { protocol, providerId, baseUrl, model, maxTokens } = config.byok;
  if (config.mode !== 'byok' || !endpoint(protocol, providerId, baseUrl) || !model.trim()) return null;
  return createStoredExecutionCredentialPort({
    async readStored(scope) {
      const stored = await credentials.open({ ...scope, protocol, providerId, baseUrl });
      return stored && { ...stored, protocol, model, maxTokens: maxTokens ?? null };
    },
  }).resolve({ requestBody: {}, workspaceId, principalId });
}

type TurnCredential = NonNullable<Awaited<ReturnType<typeof resolveTurnCredential>>>;

export async function runHostedTurn({ credential, messages, system, tools, executeTool, onEvent, signal, adapters = providerTurnAdapters, preserveNumericDiagnostic }:
  Pick<ProviderToolTurnInput, 'messages' | 'system' | 'tools' | 'onEvent'> & {
    credential: TurnCredential; signal: AbortSignal; adapters?: ProviderTurnAdapters;
    executeTool: (call: Parameters<ProviderToolTurnInput['executeTool']>[0]) => Promise<ProviderToolResult & { publicContract?: boolean }>;
    preserveNumericDiagnostic?: (call: Parameters<ProviderToolTurnInput['executeTool']>[0]) => boolean;
  }) {
  const safe = (text: string, redactPii: boolean, publicContract: boolean) => {
    const redact = (input: string) => redactSecrets({ input }, { redactPii, exactSecrets: [credential.apiKey] });
    const prefix = /^\[jini:[a-z_]+\][^\n]*\n/.exec(text)?.[0] ?? '';
    try {
      // Redact JSON values rather than replacing delimiters in an already serialized result.
      return prefix + JSON.stringify(JSON.parse(text.slice(prefix.length)), (key, value: unknown) => {
        if (typeof value === 'string') {
          const label = `${key}="jenzi-value-probe"`;
          return !publicContract && key && redact(label) !== label ? '[redacted key]' : redact(value);
        }
        if (typeof value === 'number' && redactPii) {
          const scrubbed = redact(String(value));
          return scrubbed === String(value) ? value : scrubbed;
        }
        return value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).map(([name, field]) => [redact(name), field])) : value;
      });
    } catch {
      return redact(text);
    }
  };
  let failed = false;
  const result = await runProviderToolTurn({
    adapters, ...credential, system, messages, tools,
    async executeTool(call) {
      signal.throwIfAborted();
      const { content, isError, publicContract = false } = await executeTool(call);
      const redactPii = isError || !preserveNumericDiagnostic?.(call);
      return { isError, content: typeof content === 'string' ? safe(content, redactPii, publicContract)
        : content.map(block => block.type === 'text' ? { ...block, text: safe(block.text, redactPii, publicContract) } : block) };
    },
    onEvent(event) {
      if (event.type === 'error') {
        failed = true;
        return; // Do not echo a raw response body that may contain credentials.
      }
      onEvent(event);
    },
  }, { baseUrl: credential.baseUrl, maxTokens: credential.maxTokens, signal });
  signal.throwIfAborted();
  if (failed || result.stopReason === 'error') throw new Error('The selected provider could not complete this turn.');
}
