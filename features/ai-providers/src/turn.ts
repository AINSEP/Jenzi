import { classifyAgentServiceFailure } from '@jini-ai/agent-runtime';
import { createStoredExecutionCredentialPort } from '@jini-ai/agent-runtime/providers/credentials';
import { providerTurnAdapters, runProviderToolTurn, type ProviderToolResult, type ProviderToolTurnInput, type ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { classifyToolError } from '@jini-ai/core/contracts/ai-trace';
import { redactSecrets, redactValue } from '@jini-ai/core';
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

/** Why the provider refused, in Jenzi's words. Its response body may hold credentials and is never shown. */
function refusalCause(message: string, status: string) {
  const text = `${status} ${message}`;
  const code = classifyAgentServiceFailure({ text });
  if (code === 'AGENT_AUTH_REQUIRED' || /authentication_error|invalid[ _-](x-)?api[ _-]key|permission_error/i.test(text)) {
    return { code: 'AGENT_AUTH_REQUIRED', vendorMessage: 'The provider refused the saved key. Check the key in Settings.' };
  }
  if (code === 'RATE_LIMITED') return { code, vendorMessage: 'The provider’s usage or rate limit was reached. Wait, then send again.' };
  if (/prompt is too long|context[ _]length|context window|maximum context|request_too_large/i.test(text)) {
    return { code: 'CONTEXT_TOO_LONG', vendorMessage: 'The conversation is too long for this model. Start a new chat or shorten the message.' };
  }
  if (code === 'UPSTREAM_UNAVAILABLE') return { code, vendorMessage: 'The provider is not available right now. Try again shortly.' };
  if (classifyToolError({ content: text }) === 'timeout') {
    return { code: 'UPSTREAM_UNAVAILABLE', vendorMessage: 'The provider request timed out. Try again shortly.' };
  }
  if (status === '400') {
    return { code: 'BAD_REQUEST', vendorMessage: 'The provider rejected the request. Check the model and message before retrying.' };
  }
  return undefined;
}

type TurnCredential = NonNullable<Awaited<ReturnType<typeof resolveTurnCredential>>>;

export async function runHostedTurn({ credential, messages, system, tools, executeTool, onEvent, signal, adapters = providerTurnAdapters, preserveNumericDiagnostic }:
  Pick<ProviderToolTurnInput, 'messages' | 'system' | 'tools' | 'onEvent'> & {
    credential: TurnCredential; signal: AbortSignal; adapters?: ProviderTurnAdapters;
    executeTool: (call: Parameters<ProviderToolTurnInput['executeTool']>[0]) => Promise<ProviderToolResult & { publicContract?: boolean }>;
    preserveNumericDiagnostic?: (call: Parameters<ProviderToolTurnInput['executeTool']>[0]) => boolean;
  }) {
  const safe = (text: string, redactPii: boolean, publicContract: boolean) => {
    // Public command contracts name ordinary fields `key` or `token`; mask only the provider key there.
    const options = { redactPii, exactSecrets: [credential.apiKey], ...publicContract && { policy: 'exact-only' as const } };
    const prefix = /^\[jini:[a-z_]+\][^\n]*\n/.exec(text)?.[0] ?? '';
    try {
      // Redact JSON values rather than replacing delimiters in an already serialized result.
      // redactValue keeps unlabeled numbers, so a PII-like number becomes a string it will mask.
      const value = JSON.parse(text.slice(prefix.length), (_key, item: unknown) => redactPii && typeof item === 'number'
        && redactSecrets({ input: String(item) }, options) !== String(item) ? String(item) : item);
      return prefix + JSON.stringify(redactValue({ value }, options));
    } catch {
      return redactSecrets({ input: text }, options);
    }
  };
  let failed = false;
  let refusal: ReturnType<typeof refusalCause>;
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
        const status = 'code' in event ? String(event.code) : '';
        refusal = refusalCause(event.message, status);
        return; // Do not echo a raw response body that may contain credentials.
      }
      onEvent(event);
    },
  }, { baseUrl: credential.baseUrl, maxTokens: credential.maxTokens, signal });
  signal.throwIfAborted();
  if (failed || result.stopReason === 'error') {
    const error = new Error('The selected provider could not complete this turn.');
    throw refusal ? Object.assign(error, { failure: refusal }) : error;
  }
}
