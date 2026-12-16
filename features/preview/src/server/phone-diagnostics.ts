import { redactSecrets } from '@jini-ai/core';
import { hasPngSignature } from '@jini-ai/core/primitives';
import type { PhoneDiagnostics } from '../phone-diagnostics.ts';

const logLimit = 4_000;
const maxImageBytes = 4_000_000; // The assistant's per-file upload limit.
type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {};

function text(value: unknown) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value !== 'string') return '';
  // Never cut through a credential before redaction or stringify nested phone objects.
  return value.length > 16_384 ? '[Long console value omitted]' : value;
}

function clean(input: string) {
  return redactSecrets({ input }).replace(/\/(?:Users|home)\/[^/\s]+|[A-Z]:\\Users\\[^\\\s]+/gi, '~').trim();
}

function description(value: unknown) {
  const arg = fields(value);
  return text(arg.value ?? arg.description ?? arg.unserializableValue ?? arg.subtype ?? arg.type);
}

function stack(trace: unknown) {
  const frames = fields(trace).callFrames;
  if (!Array.isArray(frames)) return '';
  return frames.slice(0, 12).map(frame => {
    const { functionName, url, lineNumber, columnNumber } = fields(frame);
    const line = typeof lineNumber === 'number' ? ':' + (lineNumber + 1) : '';
    const column = typeof columnNumber === 'number' ? ':' + (columnNumber + 1) : '';
    return '    at ' + (text(functionName) || '<anonymous>') + ' ' + text(url) + line + column;
  }).join('\n');
}

/** One debugger target owns this buffer. React Native reports uncaught errors through console.error as well as CDP exceptions. */
export function createPhoneDiagnostics() {
  let logs = '';
  let error: string | undefined;
  function event(method: string, params: Fields) {
    if (method === 'Runtime.executionContextsCleared') {
      logs = '';
      error = undefined;
      return;
    }
    const exception = method === 'Runtime.exceptionThrown';
    if (!exception && method !== 'Runtime.consoleAPICalled') return;
    const detail = exception ? fields(params.exceptionDetails) : params;
    const args = Array.isArray(params.args) ? params.args.slice(0, 20) : [];
    const message = clean(exception ? description(detail.exception) || text(detail.text) : args.map(description).join(' '));
    if (!message) return;
    const failed = exception || params.type === 'error' || params.type === 'assert';
    if (failed) error = clean(message + '\n' + stack(detail.stackTrace)).slice(0, logLimit);
    const level = failed ? 'Error' : params.type === 'warning' ? 'Warning' : 'Log';
    logs = (logs + '\n' + level + ' · ' + message.slice(0, logLimit)).trimStart().slice(-logLimit);
  }
  function snapshot(): PhoneDiagnostics { return { logs, error }; }
  async function capture(send: () => Promise<Fields>) {
    const { data } = await send();
    if (typeof data !== 'string' || data.length > 4 * Math.ceil(maxImageBytes / 3)) return;
    const body = Buffer.from(data, 'base64');
    if (body.length <= maxImageBytes && hasPngSignature({ body }) && body.toString('base64') === data) return data;
  }
  return { event, snapshot, capture };
}
