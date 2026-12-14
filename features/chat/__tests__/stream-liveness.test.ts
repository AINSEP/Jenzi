import { expect, test } from 'vitest';
import { withStreamLiveness } from '../src/server/stream-liveness.ts';

test('every engine event counts as progress, including empty thinking deltas and usage reports', () => {
  const seen: string[] = [];
  let beats = 0;
  const record = withStreamLiveness(() => { beats += 1; }, (event: { kind: string; payload?: { type: string; delta?: string } }) => {
    seen.push(event.kind);
  });
  record({ kind: 'agent', payload: { type: 'thinking_delta', delta: '' } });
  record({ kind: 'agent', payload: { type: 'usage' } });
  record({ kind: 'stderr' });
  expect(beats).toBe(3);
  expect(seen).toEqual(['agent', 'agent', 'stderr']);
});

test('a progress callback that throws never loses the event', () => {
  const seen: number[] = [];
  const record = withStreamLiveness(() => { throw new Error('watchdog gone'); }, (event: number) => { seen.push(event); });
  expect(() => record(1)).not.toThrow();
  expect(seen).toEqual([1]);
});

test('the daemon\'s own slow-run notice is not engine liveness, or a silent engine would never time out', () => {
  let beats = 0;
  const record = withStreamLiveness(() => { beats += 1; }, () => {});
  record({ kind: 'agent', payload: { type: 'slow_running' } });
  record({ kind: 'agent', payload: { type: 'slow_running' } });
  expect(beats).toBe(0);
  record({ kind: 'agent', payload: { type: 'text_delta', delta: 'hi' } });
  expect(beats).toBe(1);
});
