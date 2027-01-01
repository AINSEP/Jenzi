import { expect, test, vi } from 'vitest';
import { createChatRuns } from '../server/chat-runs.ts';

test('two refused end writes signal uncertainty and a later follow recovers only that run', async () => {
  const row = { owner: 'owner', scope: 'scope', thread: 'thread', runId: 'reply', status: 'running' as const, seq: 1 };
  const frames: { kind: string; seq: number; data: unknown }[] = [];
  let writable = false;
  const run = vi.fn(async () => ({ text: '' }));
  const report = vi.fn();
  const signal = new AbortController().signal;
  const runs = createChatRuns({
    byId: () => frames.length ? { ...row, seq: 2, status: 'failed' } : row,
    frames: (_, after) => frames.filter(frame => frame.seq > after),
    events: () => [], rewrite() {},
    checkpoint(id, kind, data) {
      expect(id).toBe(row.runId);
      if (kind !== 'end') return;
      if (!writable) throw new Error('storage unavailable');
      frames.push({ seq: 2, kind, data });
    },
  }, signal, report);
  await runs.launch(row, undefined, run, () => {});
  expect(report).toHaveBeenCalledTimes(2);
  const events: string[] = [];
  await runs.follow(row, 1, undefined, signal, kind => events.push(kind));
  expect(events).toEqual(['unconfirmed']);
  expect(await runs.stop(row)).toBeUndefined();
  writable = true;
  await runs.follow(row, 1, undefined, signal, kind => events.push(kind));
  expect(events).toEqual(['unconfirmed', 'end']);
  expect(await runs.stop(row)).toMatchObject({ status: 'failed' });
  expect(frames).toHaveLength(1);
  expect(run).toHaveBeenCalledOnce();
});
