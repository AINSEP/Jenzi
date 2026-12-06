import type { Invoke } from './contracts';

let windowId: string | undefined;
export const shellWindowId = () => (windowId ??= crypto.randomUUID());

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export const invoke: Invoke = async (tool, input, signal) => {
  const response = await fetch('/api/tools/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, input }), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error ?? 'The action failed.', response.status);
  return result;
};
