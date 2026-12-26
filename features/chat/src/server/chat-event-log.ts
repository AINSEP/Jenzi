import { isNonArrayRecord } from '@jini-ai/core';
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
  const parsed = { value: block };
  if (!isNonArrayRecord(parsed) || parsed.value.type !== 'image') return line;
  const image = { value: 'source' in parsed.value ? parsed.value.source : parsed.value };
  return isNonArrayRecord(image) && typeof image.value.data === 'string' ? '[image]' : line;
}

const imageDataUri = /data:image\/[\w.+-]+(?:;[^,;\s]+)*;base64,[\da-z+/=]+/gi;
const base64Asset = /^[\da-z+/]+={0,2}$/i;
const omittedImage = '[image]';

// jini-first: glue — only the event copy loses binary arguments from Jenzi's asset and theme tools.
export function projectToolInput(value: unknown, assetMap = false): unknown {
  if (typeof value === 'string') {
    if (assetMap && base64Asset.test(value)) return omittedImage;
    return value.replace(imageDataUri, omittedImage);
  }
  if (Array.isArray(value)) return value.map(item => projectToolInput(item));
  if (!value || typeof value !== 'object') return value;
  const fields = Object.entries(value);
  const imageBlock = fields.some(([key, item]) => (key === 'type' && item === 'image') ||
    ((key === 'media_type' || key === 'mimeType') && typeof item === 'string' && item.startsWith('image/')));
  return Object.fromEntries(fields.map(([key, item]) => [
    key, imageBlock && key === 'data' && typeof item === 'string' ? omittedImage
      : projectToolInput(item, (key === 'assets' || key === 'images') || assetMap && typeof item === 'string'),
  ]));
}

function projectToolResult<T extends object & { type: unknown }>(payload: T): T {
  if (payload.type !== 'tool_result' || !('content' in payload) || typeof payload.content !== 'string') return payload;
  const content = payload.content.includes('"image"') ? payload.content.split('\n').map(projectLine).join('\n') : payload.content;
  if (!('media' in payload) && content === payload.content) return payload;
  return { ...payload, content, media: undefined };
}

/** Images belong to the model response. Only the event copy goes to traces and chat history. */
export function projectChatPayload<T>(payload: T): T {
  if (!payload || typeof payload !== 'object' || !('type' in payload)) return payload;
  if (payload.type === 'tool_use' && 'input' in payload) {
    return { ...payload, input: projectToolInput(payload.input) };
  }
  return projectToolResult(payload);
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
