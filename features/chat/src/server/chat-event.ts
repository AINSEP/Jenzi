import { translateRunAgentPayload } from '@jini-ai/chat/core/run-events';
import type { AgentEvent } from '@jini-ai/core/contracts/site/chat-core';

const shown = new Set(['tool_use', 'tool_result', 'thinking_delta', 'usage', 'slow_running']);

/** The engine events the chat shows as they are. Reply text is joined separately, so it is not one of them. */
export function chatEvent(payload: Parameters<typeof translateRunAgentPayload>[0]['payload']): AgentEvent | null {
  return shown.has(payload.type) ? translateRunAgentPayload({ payload }) : null;
}
