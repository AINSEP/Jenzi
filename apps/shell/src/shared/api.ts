import type { Invoke } from './contracts';

export const invoke: Invoke = async (tool, input, signal) => {
  const response = await fetch('/api/tools/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, input }), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The action failed.');
  return result;
};
