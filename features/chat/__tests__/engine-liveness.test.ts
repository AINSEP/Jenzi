import { expect, test, vi } from 'vitest';
import { parseCpuTime, treeCpuMs, watchEngineLiveness } from '../src/server/engine-liveness.ts';

test('parses ps CPU time formats', () => {
  expect(parseCpuTime('0:01.50')).toBe(1500);
  expect(parseCpuTime('1:02:03')).toBe(3_723_000);
  expect(parseCpuTime('2-00:00:10')).toBe(172_810_000);
  expect(parseCpuTime('junk')).toBe(0);
});

test('sums the engine process and its descendants only', () => {
  const table = ' 10 1 0:01.00\n 11 10 0:02.00\n 12 11 0:03.00\n 20 1 9:00.00\n';
  expect(treeCpuMs(table, 10)).toBe(6000);
});

test('reports progress only when the engine tree used CPU since the last look', async () => {
  const tables = [' 10 1 0:01.00', ' 10 1 0:01.00', ' 10 1 0:01.50', ' 10 1 0:01.50'];
  let tick = () => {};
  const onProgress = vi.fn();
  watchEngineLiveness({ pid: 10, onProgress, sample: async () => tables.shift()!, schedule: callback => { tick = callback; return 0; }, clear: () => {} });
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
