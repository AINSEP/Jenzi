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

export function phonePng(data: unknown) {
  if (typeof data !== 'string' || data.length > 4 * Math.ceil(maxImageBytes / 3)) return;
  const body = Buffer.from(data, 'base64');
  if (body.length < 33 || body.length > maxImageBytes || !hasPngSignature({ body }) ||
    body.toString('ascii', 12, 16) !== 'IHDR' || body.toString('base64') !== data) return;
  return data;
}

/** One live device owns this buffer. Both transports redact before limiting the stored text. */
export function createPhoneDiagnostics() {
  let logs = '';
  let error: string | undefined;
  function record(level: 'Log' | 'Warning' | 'Error', message: string, trace = '', components = '') {
    const body = clean(message);
    if (!body) return;
    if (level === 'Error') {
      // Keep the component location even if Hermes supplies a very long JS stack.
      const react = clean(components).slice(0, 1200);
      const failure = clean(body + '\n' + trace).slice(0, logLimit - (react ? react.length + 1 : 0));
      error = react ? failure + '\n' + react : failure;
    }
    logs = (logs + '\n' + level + ' · ' + body.slice(0, logLimit)).trimStart().slice(-logLimit);
  }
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
    const message = exception ? description(detail.exception) || text(detail.text) : args.map(description).join(' ');
    const failed = exception || params.type === 'error' || params.type === 'assert';
    record(failed ? 'Error' : params.type === 'warning' ? 'Warning' : 'Log', message, failed ? stack(detail.stackTrace) : '');
  }
  function snapshot(): PhoneDiagnostics { return { logs, error }; }
  return { event, snapshot, record };
}
