import { expect, test, vi } from 'vitest';
import { createInactivityWatchdog } from '@jini-ai/daemon';
import { listProcessUsage } from '@jini-ai/platform/process';
import { treeCpuMs, watchEngineLiveness } from '../src/server/engine-liveness.ts';
import { withStreamLiveness } from '../src/server/stream-liveness.ts';

const sampleRows = (table: string) => listProcessUsage({
  platform: 'linux',
  run: async () => ({ ok: true, stderr: '', stdout: table.trim().split('\n').map(line => {
    const [pid, ppid, cpu] = line.trim().split(/\s+/);
    return [pid, ppid, 1, cpu, 'engine'].join(' ');
  }).join('\n') }),
});

test('parses ps CPU time formats', async () => {
  const parseCpuTime = async (value: string) => treeCpuMs(await sampleRows('10 1 ' + value), 10);
  expect(await parseCpuTime('0:01.50')).toBe(1500);
  expect(await parseCpuTime('1:02:03')).toBe(3_723_000);
  expect(await parseCpuTime('2-00:00:10')).toBe(172_810_000);
  expect(await parseCpuTime('junk')).toBe(0);
});

test('sums the engine process and its descendants only', async () => {
  const table = ' 10 1 0:01.00\n 11 10 0:02.00\n 12 11 0:03.00\n 20 1 9:00.00\n';
  expect(treeCpuMs(await sampleRows(table), 10)).toBe(6000);
});

test('reports progress only when the engine tree used CPU since the last look', async () => {
  const tables = [' 10 1 0:01.00', ' 10 1 0:01.00', ' 10 1 0:01.50', ' 10 1 0:01.50'];
  let tick = () => {};
  const onProgress = vi.fn();
  watchEngineLiveness({ pid: 10, onProgress, sample: () => sampleRows(tables.shift()!), schedule: callback => { tick = callback; return 0; }, clear: () => {} });
  for (let i = 0; i < 4; i++) { tick(); await new Promise(resolve => setImmediate(resolve)); }
  expect(onProgress).toHaveBeenCalledTimes(1);
});

test('does nothing without a pid or when ps is unavailable', async () => {
  const onProgress = vi.fn();
  expect(watchEngineLiveness({ pid: undefined, onProgress })).toBeTypeOf('function');
  let tick = () => {};
  watchEngineLiveness({ pid: 1, onProgress, sample: async () => { throw new Error('no ps'); }, schedule: callback => { tick = callback; return 0; }, clear: () => {} });
  tick(); tick();
  await new Promise(resolve => setImmediate(resolve));
  expect(onProgress).not.toHaveBeenCalled();
});

test('a stopped sampler ignores queued ticks and the in-flight reading, even when close follows exit', async () => {
  let tick = () => {};
  const clear = vi.fn();
  const onProgress = vi.fn();
  let finish = (_rows: Awaited<ReturnType<typeof sampleRows>>) => {};
  const pending = new Promise<Awaited<ReturnType<typeof sampleRows>>>(resolve => { finish = resolve; });
  const sample = vi.fn().mockResolvedValueOnce(await sampleRows('10 1 0:01.00')).mockReturnValue(pending);
  const stop = watchEngineLiveness({ pid: 10, sample, onProgress, clear, schedule: callback => { tick = callback; } });
  tick();
  await new Promise(resolve => setImmediate(resolve));
  tick();
  stop();
  stop();
  finish(await sampleRows('10 1 0:02.00'));
  await new Promise(resolve => setImmediate(resolve));
  tick();
  expect(clear).toHaveBeenCalledTimes(1);
  expect(sample).toHaveBeenCalledTimes(2);
  expect(onProgress).not.toHaveBeenCalled();
});

test('silent child CPU keeps a turn alive, but only daemon notices and unrelated CPU cannot', async () => {
  vi.useFakeTimers();
  const onTimeout = vi.fn();
  const watchdog = createInactivityWatchdog({ timeoutMs: 180_000, onTimeout });
  const progress = () => watchdog.noteActivity({});
  const record = vi.fn();
  const stream = withStreamLiveness(progress, record);
  let seconds = 0;
  const stop = watchEngineLiveness({ pid: 10, onProgress: progress, sample: () =>
    sampleRows(`10 1 0:01\n11 10 0:${Math.min(++seconds, 12)}\n20 1 0:${seconds}`) });
  try {
    // Twelve 20-second samples, then CPU plateaus while the daemon continues to report a slow run.
    await vi.advanceTimersByTimeAsync(240_000);
    expect(onTimeout).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(45_000);
      stream({ kind: 'agent', payload: { type: 'slow_running' } });
    }
    expect(record).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(44_999);
    expect(onTimeout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    watchdog.cancel({});
    vi.useRealTimers();
  }
});
