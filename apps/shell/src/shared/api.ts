import { isIncidentId } from '@jini-ai/core/errors/reporter';
import { createHttpTransport } from '@jini-ai/admin/core';
import type { Invoke } from './contracts';

let windowId: string | undefined;
export const shellWindowId = () => (windowId ??= crypto.randomUUID());

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number, readonly code?: string, readonly errorId?: string) { super(message); this.status = status; }
}

/** Transport for Jini's owner-only admin clients on the current loopback origin. */
const adminTransport = createHttpTransport({ baseUrl: '/api/admin/v1', fetch: ({ url }, init) => fetch(url, { ...init, mode: 'same-origin' }) });
export function adminRequest<T>({ path, method, body }: { path: string; method: string; body?: unknown }): Promise<T> {
  return adminTransport.request<T>({ path }, { method, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const invoke: Invoke = async (tool, input, signal) => {
  const response = await fetch('/api/tools/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, input }), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error ?? 'The action failed.', response.status, typeof result.code === 'string' ? result.code : undefined,
    isIncidentId(result.errorId) ? result.errorId : undefined);
  return result;
};
