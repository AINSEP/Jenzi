import { createInMemoryEventLog } from '@jini-ai/daemon';

// Jini's Claude adapter joins text and JSON-encoded image blocks with newlines.
// Project individual blocks so an adjacent tool message survives byte for byte.
function projectLine(line: string) {
  if (!line.includes('"image"') || !line.includes('"data"')) return line;
  let block: unknown;
  try {
    block = JSON.parse(line);
  } catch {
    // Normal tool output is free-form text, including snippets of incomplete JSON.
    return line;
  }
  if (!block || typeof block !== 'object' || !('type' in block) || block.type !== 'image') return line;
  const image = 'source' in block ? block.source : block;
  return image && typeof image === 'object' && 'data' in image && typeof image.data === 'string'
    ? '[image]' : line;
}

/** Images belong to the model response. Only the event copy goes to traces and chat history. */
export function projectChatPayload<T>(payload: T): T {
  if (!payload || typeof payload !== 'object' || !('type' in payload) || payload.type !== 'tool_result') return payload;
  if (!('content' in payload) || typeof payload.content !== 'string') return payload;
  const content = payload.content.includes('"image"') ? payload.content.split('\n').map(projectLine).join('\n') : payload.content;
  if (!('media' in payload) && content === payload.content) return payload;
  return { ...payload, content, media: undefined };
}

/** Jini fans out the appended entry to live subscribers and uses the same log for replay. */
export function createChatEventLog(): ReturnType<typeof createInMemoryEventLog> {
  const log = createInMemoryEventLog({});
  return {
    ...log,
    append(input, options) {
      const data = input.event === 'agent' ? projectChatPayload(input.data) : input.data;
      return log.append({ ...input, data }, options);
    },
  };
}
