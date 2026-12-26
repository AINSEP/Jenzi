// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import { projectToolInput } from '@jenzi/chat/server';
import { isDelegatedWrapperToolName, type AgentEvent } from '@jini-ai/chat/core';
import { decodeToolInputObject, isNonArrayRecord } from '@jini-ai/core';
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

type Fields = Record<string, unknown>;

// Providers can encode each argument envelope separately. Preserve the wire
// shape so the transcript can still match a wrapper to its canonical call.
function projectInput(input: unknown, project: (args: Fields) => Fields): unknown {
  let decoded: unknown;
  try { decoded = decodeToolInputObject({ input }); }
  catch { return input; } // Malformed arguments still explain a rejected call.
  const args = { value: decoded };
  if (!isNonArrayRecord(args)) return input;
  const next = project(args.value);
  if (next === decoded) return input;
  return typeof input === 'string' ? JSON.stringify(next) : next;
}

function projectField(args: Fields, key: string, project: (fields: Fields) => Fields): Fields {
  const next = projectInput(args[key], project);
  return next === args[key] ? args : { ...args, [key]: next };
}

function omitAssetBytes(args: Fields): Fields {
  const sources = { value: args.assets };
  if (!isNonArrayRecord(sources)) return args;
  // Keep paths and file references so a saved tool card still explains what was written.
  const assets = Object.fromEntries(Object.entries(sources.value).map(([path, source]) =>
    [path, typeof source === 'string' ? '[inline asset omitted]' : source]));
  return { ...args, assets };
}

function writerFields(args: Fields): Fields {
  return projectField(omitAssetBytes(args), 'input', omitAssetBytes);
}

function isWriter(name: string) {
  const tool = name.replace(/^mcp__.+?__/, '');
  return tool === assetWriter || tool === assetWriterAlias;
}

function gatewayFields(args: Fields): Fields {
  if (typeof args.toolId !== 'string' || !isWriter(args.toolId)) return args;
  // The gateway accepts flat fields as well as input and its args alias.
  return projectField(projectField(omitAssetBytes(args), 'input', writerFields), 'args', writerFields);
}

function delegatedFields(args: Fields): Fields {
  const keys = Object.keys(args);
  const key = keys[0];
  if (keys.length === 1 && (key === 'args' || key === 'input' || key === 'arguments')) {
    return projectField(args, key, gatewayFields);
  }
  return gatewayFields(args);
}

function toolProjection(name: string) {
  if (isDelegatedWrapperToolName({ name })) return delegatedFields;
  return isWriter(name) ? writerFields : undefined;
}

function toolInputForHistory(name: string, input: unknown): unknown {
  if (name !== 'call_mcp_tool') {
    const project = toolProjection(name);
    return project ? projectInput(input, project) : input;
  }
  return projectInput(input, args => {
    if (typeof args.ToolName !== 'string') return args;
    const project = toolProjection(args.ToolName);
    return project ? projectField(args, 'Arguments', project) : args;
  });
}

/** The tool has already received its real input; this event is only shown and saved. */
export function withoutToolSecrets(event: AgentEvent): AgentEvent {
  if (event.kind === 'tool_result') return { ...event, content: clean(event.content) };
  if (event.kind !== 'tool_use') return event;
  const input = toolInputForHistory(event.name, event.input);
  const bridge = event.bridgeCall;
  const bridgeCall = bridge && { ...bridge, input: toolInputForHistory(bridge.name, bridge.input) };
  const shown = JSON.stringify({ input: projectToolInput(input), bridgeCall: projectToolInput(bridgeCall) },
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
