import { createStoredExecutionCredentialPort } from '@jini-ai/agent-runtime/providers/credentials';
import { providerTurnAdapters, runProviderToolTurn, type ProviderToolTurnInput, type ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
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
  Pick<ProviderToolTurnInput, 'messages' | 'system' | 'tools' | 'executeTool' | 'onEvent'> & {
    credential: TurnCredential; signal: AbortSignal; adapters?: ProviderTurnAdapters;
    preserveNumericDiagnostic?: (call: Parameters<ProviderToolTurnInput['executeTool']>[0]) => boolean;
  }) {
  const safe = (input: string, redactPii = true) =>
    redactSecrets({ input: input.replaceAll(credential.apiKey, '[redacted key]') }, { redactPii });
  let failed = false;
  const result = await runProviderToolTurn({
    adapters, ...credential, system, messages, tools,
    async executeTool(call) {
      signal.throwIfAborted();
      const { content, isError } = await executeTool(call);
      const redactPii = isError || !preserveNumericDiagnostic?.(call);
      return { isError, content: typeof content === 'string' ? safe(content, redactPii)
        : content.map(block => block.type === 'text' ? { ...block, text: safe(block.text, redactPii) } : block) };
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
