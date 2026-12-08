import { createStoredExecutionCredentialPort } from '@jini-ai/agent-runtime/providers/credentials';
import { providerTurnAdapters, runProviderToolTurn, type ProviderChatMessage, type ProviderTurnAdapters, type ProviderTurnEvent } from '@jini-ai/agent-runtime/providers/tool-turn';
import { redactSecrets, type ToolRegistry } from '@jini-ai/core';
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

export async function runHostedTurn({ credential, messages, system, registry, execute, onEvent, signal, adapters = providerTurnAdapters, numericDiagnosticToolIds = [] }: {
  credential: TurnCredential; messages: readonly ProviderChatMessage[];
  system: string; registry: Pick<ToolRegistry, 'list'>; execute: (toolId: string, input: unknown) => Promise<{ status: string; output?: unknown; error?: string }>; onEvent: (event: ProviderTurnEvent) => void;
  signal: AbortSignal; adapters?: ProviderTurnAdapters; numericDiagnosticToolIds?: readonly string[];
}) {
  const safe = (input: string, redactPii = true) =>
    redactSecrets({ input: input.replaceAll(credential.apiKey, '[redacted key]') }, { redactPii });
  let failed = false;
  const result = await runProviderToolTurn({
    adapters, ...credential, system, messages,
    tools: registry.list({}),
    async executeTool({ name, input }) {
      signal.throwIfAborted();
      const result = await execute(name, input);
      if (result.status === 'completed') {
        // Phone-number patterns must not turn trusted numeric diagnostics into invalid JSON.
        return { content: safe(JSON.stringify(result.output ?? null), !numericDiagnosticToolIds.includes(name)) };
      }
      return { isError: true, content: safe(result.error ?? `Tool did not complete (${result.status}).`) };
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
