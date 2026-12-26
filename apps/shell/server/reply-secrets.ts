// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import { isDelegatedWrapperToolName, type AgentEvent } from '@jini-ai/chat/core';
import { isNonArrayRecord } from '@jini-ai/core';
import { createToolNameMap } from '@jini-ai/core/tool-exposure';
import { createStreamingRedactor } from '@jini-ai/core/redaction';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

// Vendor key shapes only: label and personal-data rules would blank ordinary code and preview addresses.
function clean(text: string): string {
  return redactSecretShapes({ text, policy: { vendorOnly: true } }).text;
}

export function streamReplyText() {
  const redactor = createStreamingRedactor({ vendorKeys: true });
  let highSurrogate = '';
  return {
    push(delta: string) {
      const text = highSurrogate + delta;
      // Each event is persisted and displayed separately, so hold a split Unicode pair together.
      highSurrogate = /[\uD800-\uDBFF]$/.exec(text)?.[0] ?? '';
      return redactor.push(text.slice(0, text.length - highSurrogate.length));
    },
    flush() {
      return redactor.push(highSurrogate) + redactor.flush();
    },
  };
}

const assetWriter = 'workspace.write_files';
const assetWriterNames = createToolNameMap({ toolIds: [assetWriter] });
const assetWriterAlias = assetWriterNames.wireNameFor({ toolId: assetWriter });

function withoutInlineAssets(name: string, input: unknown): unknown {
  const tool = name.replace(/^mcp__.+?__/, '');
  if (tool !== assetWriter && tool !== assetWriterAlias) return input;
  const args = { value: input };
  if (!isNonArrayRecord(args)) return input;
  const sources = { value: args.value.assets };
  if (!isNonArrayRecord(sources)) return input;
  // Keep paths and file references so a saved tool card still explains what was written.
  const assets = Object.fromEntries(Object.entries(sources.value).map(([path, source]) =>
    [path, typeof source === 'string' ? '[inline asset omitted]' : source]));
  return { ...args.value, assets };
}

function delegatedInputForHistory(name: string, input: unknown): unknown {
  if (!isDelegatedWrapperToolName({ name })) return withoutInlineAssets(name, input);
  const args = { value: input };
  if (!isNonArrayRecord(args) || typeof args.value.toolId !== 'string') return input;
  return { ...args.value, input: withoutInlineAssets(args.value.toolId, args.value.input) };
}

function toolInputForHistory(name: string, input: unknown): unknown {
  if (name !== 'call_mcp_tool') return delegatedInputForHistory(name, input);
  const args = { value: input };
  if (!isNonArrayRecord(args) || typeof args.value.ToolName !== 'string') return input;
  const { ToolName, Arguments } = args.value;
  return { ...args.value, Arguments: delegatedInputForHistory(ToolName, Arguments) };
}

/** The tool has already received its real input; this event is only shown and saved. */
export function withoutToolSecrets(event: AgentEvent): AgentEvent {
  if (event.kind === 'tool_result') return { ...event, content: clean(event.content) };
  if (event.kind !== 'tool_use') return event;
  const input = toolInputForHistory(event.name, event.input);
  const bridge = event.bridgeCall;
  const bridgeCall = bridge && { ...bridge, input: toolInputForHistory(bridge.name, bridge.input) };
  const shown = JSON.stringify({ input, bridgeCall },
    (_key, value: unknown) => typeof value === 'string' ? clean(value) : value);
  return { ...event, ...JSON.parse(shown) as Pick<typeof event, 'input' | 'bridgeCall'> };
}

/**
 * Redacts keys that arrived split over several saved text or thinking pieces. One event is returned per
 * input event; a run containing a key keeps its whole redacted text in its first piece.
 */
export function withoutReplySecrets(events: AgentEvent[]): AgentEvent[] {
  const saved = [...events];
  let pieces: number[] = [];
  let kind: 'text' | 'thinking' | undefined;
  function close() {
    const joined = pieces.map(index => (saved[index] as { text: string }).text).join('');
    const redacted = clean(joined);
    if (redacted !== joined) {
      pieces.forEach((index, position) => {
        saved[index] = { ...saved[index], text: position ? '' : redacted } as AgentEvent;
      });
    }
    pieces = [];
  }
  events.forEach((event, index) => {
    if (event.kind === 'status') return;
    const next = event.kind === 'text' || event.kind === 'thinking' ? event.kind : undefined;
    if (next !== kind) close();
    kind = next;
    if (next) pieces.push(index);
  });
  close();
  return saved;
}
