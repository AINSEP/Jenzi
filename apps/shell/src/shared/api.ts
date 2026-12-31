import { createBrowserObservabilityPort } from '@jini-ai/observability';
import { browserObservabilityPath } from './paths';
import { formatIncidentCopy, isIncidentId } from '@jini-ai/core/errors/reporter';
import { createHttpTransport } from '@jini-ai/admin/core';
import { isNonArrayRecord } from '@jini-ai/core/records';
import { createTracedFetch } from '@jini-ai/ui/browser';
import { orFallbackSync } from '@jini-ai/core/errors/idioms';
import { appIdPattern, type Invoke } from './contracts';

export const browserObservability = createBrowserObservabilityPort({ path: browserObservabilityPath });
// Adds a trace header to every request, so use it only for paths on Jenzi's own server.
const tracedFetch = createTracedFetch({ observability: browserObservability });

let windowId: string | undefined;
function identifyWindow() {
  const fresh = crypto.randomUUID();
  return orFallbackSync<string>({ step: 'Restore the shell window on reload', fallback: fresh, work() {
    // A new tab can inherit a copy of session storage from its opener.
    const key = 'jenzi:window';
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const saved = navigation?.type === 'reload' && sessionStorage.getItem(key);
    if (saved && appIdPattern.test(saved)) return saved;
    sessionStorage.setItem(key, fresh);
    return fresh;
  } });
}
export const shellWindowId = () => (windowId ??= identifyWindow());

const toolFailureFallback = 'The action failed.';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number, readonly code?: string, readonly errorId?: string) { super(message); this.status = status; }
}

export function toolResponseError(body: unknown, status: number, fallback = toolFailureFallback): ApiError {
  const input = { value: body };
  const envelope = isNonArrayRecord(input) ? input.value : {};
  const nested = { value: envelope.error };
  const detail = isNonArrayRecord(nested) ? nested.value : envelope;
  const message = typeof envelope.error === 'string' ? envelope.error : detail.message;
  const reference = detail.errorId ?? detail.requestId;
  return new ApiError(typeof message === 'string' ? message : fallback, status,
    typeof detail.code === 'string' ? detail.code : undefined, isIncidentId(reference) ? reference : undefined);
}

// jini-first: glue — present Jenzi tool failures with the caller's action-specific copy.
export function toolActionNotice(cause: unknown, fallback: string, fallbackCode: string): string {
  const failure = cause instanceof ApiError ? cause : undefined;
  const code = failure?.code || (cause instanceof SyntaxError ? 'INVALID_RESPONSE'
    : cause instanceof TypeError ? 'NETWORK_ERROR' : fallbackCode);
  const approvedCopy = failure?.message && failure.message !== toolFailureFallback ? failure.message : fallback;
  const reference = failure?.errorId;
  const message = approvedCopy.includes(code) ? approvedCopy : `${approvedCopy} [${code}]`;
  return formatIncidentCopy({ message, reference: reference && !message.includes(reference) ? reference : undefined });
}

/** Transport for Jini's owner-only admin clients on the current loopback origin. */
const adminTransport = createHttpTransport({ baseUrl: '/api/admin/v1', fetch: ({ url }, init) => fetch(url, { ...init, mode: 'same-origin' }) });
export function adminRequest<T>({ path, method, body }: { path: string; method: string; body?: unknown }): Promise<T> {
  return adminTransport.request<T>({ path }, { method, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const invoke: Invoke = async (tool, input, signal) => {
  const path = '/api/tools/call';
  const tracker = browserObservability.trackRequest({ method: 'POST', path });
  let statusCode = 0;
  try {
    const url = globalThis.location ? new URL(path, globalThis.location.origin).href : path;
    const response = await tracedFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, input }), signal,
    });
    statusCode = response.status;
    const result = await response.json().catch(error => {
      if (!(error instanceof SyntaxError)) throw error;
      throw new ApiError(toolFailureFallback, response.status, 'INVALID_RESPONSE');
    });
    if (!response.ok) throw toolResponseError(result, response.status);
    return result;
  } finally {
    tracker.end({ statusCode, routePattern: path });
  }
};
