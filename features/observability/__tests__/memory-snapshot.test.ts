import assert from 'node:assert/strict';
import { test } from 'vitest';
import * as observability from '../src/server/index.ts';
import type { ProcessUsage } from '@jini-ai/core/contracts/site/platform-process';

const processRow = (pid: number, ppid: number, rssBytes = 10, cpuSeconds = 0, name = 'node') =>
  ({ pid, ppid, rssBytes, cpuSeconds, name });

function sampler() {
  assert.equal(typeof observability.createMemorySnapshotReader, 'function', 'Observability has no desktop snapshot policy');
  let now = 0;
  const previews: observability.MemoryPreviews = { sharedAppIds: [], owned: [] };
  let rows: ProcessUsage[] = [];
  let listCalls = 0;
  let listed: Promise<readonly ProcessUsage[]> | undefined;
  const sampled: number[][] = [];
  const read = observability.createMemorySnapshotReader({
    desktopPid: 1, platform: 'darwin', monotonicNow: () => now, wallNow: () => now + 1000,
    previews: () => ({ ...previews }),
    async listUsage() { listCalls++; return listed ?? rows; },
    electronMetrics: () => [{ pid: 2, type: 'Tab', creationTime: 22 },
      { pid: 10, type: 'Utility', serviceName: 'network.mojom.NetworkService', creationTime: 23 }],
    async readMemory(usages) {
      sampled.push(usages.map(({ pid }) => pid));
      return usages.map(usage => ({ ...usage, memoryMetric: 'rss', rawRssBytes: usage.rssBytes }));
    },
    memoryMetric: () => 'rss',
  });
  return { read, previews, sampled, count: () => listCalls, setRows: (next: ProcessUsage[]) => { rows = next; },
    defer: (pending: Promise<readonly ProcessUsage[]>) => { listed = pending; }, advance: (ms = 5000) => { now += ms; } };
}

test('attributes owned PIDs once and excludes probes and foreign roots', async () => {
  const s = sampler();
  s.setRows([processRow(1, 0), processRow(2, 1), processRow(3, 1), processRow(4, 3),
    processRow(5, 1, 10, 0, 'ps'), processRow(6, 5), processRow(7, 0), processRow(8, 7), processRow(9, 4)]);
  s.previews.sharedAppIds = ['shared', 'shared'];
  s.previews.owned = [{ appId: 'phone', pid: 3, identity: {}, kind: 'metro' },
    { appId: 'phone', pid: 3, identity: {}, kind: 'metro' },
    { appId: 'foreign', pid: 7, identity: {}, kind: 'server' },
    { appId: 'server', pid: 4, identity: {}, kind: 'server' }];
  const snapshot = await s.read();
  assert.deepEqual(s.sampled, [[1, 2, 3, 4, 9]]);
  assert.deepEqual(snapshot.groups.map(g => [g.appId, g.processes.map(p => p.pid), g.memoryBytes, g.canStop]),
    [[null, [1, 2], 20, false], ['phone', [3], 10, true], ['server', [4, 9], 20, false]]);
  assert.deepEqual(snapshot.sharedPreviewIds, ['shared']);
  assert.equal(snapshot.groups[0].processes[1].role, 'renderer');
  assert.equal(snapshot.total.memoryBytes, 50);
  assert.equal(snapshot.approximate, true);
  assert.equal(JSON.stringify(snapshot).includes('node'), false, 'Raw executable names should not be returned');
});

test('names the compiler and network rows', async () => {
  const s = sampler();
  s.setRows([processRow(1, 0), processRow(10, 1), processRow(11, 1, 10, 0, 'esbuild'), processRow(12, 1)]);
  const [app] = (await s.read()).groups;
  assert.deepEqual(app.processes.map(p => [p.pid, p.role]),
    [[1, 'main'], [10, 'network'], [11, 'compiler'], [12, 'process']]);
});

test('warns at decimal memory and two CPU intervals', async () => {
  const s = sampler();
  const metro = { appId: 'phone', pid: 3, identity: {}, kind: 'metro' } as const;
  s.previews.owned = [metro];
  async function at(seconds: number, bytes = 1_500_000_000) {
    s.setRows([processRow(1, 0, 10, 0), processRow(3, 1, bytes, seconds)]);
    const result = await s.read({ panelOpen: true });
    s.advance();
    return result.groups[1];
  }
  const first = await at(0, 1_499_999_999);
  assert.equal(first.memoryWarning, false);
  assert.equal(first.cpuPercent, null);
  const second = await at(4);
  assert.equal(second.memoryWarning, true);
  assert.equal(second.cpuPercent, 80);
  assert.equal(second.cpuWarning, false);
  const third = await at(8);
  assert.equal(third.cpuWarning, true);
  s.previews.owned = [{ ...metro, identity: {} }];
  assert.equal((await at(12)).cpuPercent, null, 'A replaced Metro handle must reset its PID history');
  assert.equal((await at(16)).cpuWarning, false);
  assert.equal((await at(8)).cpuPercent, null, 'A regressed counter must reset history');
});

test('keeps unknowns null and shares one sample across readers', async () => {
  const s = sampler();
  let release!: (rows: readonly ProcessUsage[]) => void;
  s.defer(new Promise(resolve => { release = resolve; }));
  const ipc = s.read({ panelOpen: true });
  const ai = s.read();
  release([processRow(1, 0), processRow(2, 1, NaN)]);
  const [a, b] = await Promise.all([ipc, ai]);
  assert.strictEqual(a, b);
  assert.equal(s.count(), 1);
  assert.equal(a.groups[0].processes[1].memoryBytes, null);
  assert.equal(a.total.memoryBytes, null);
  assert.equal(a.total.cpuPercent, null);
  assert.equal(a.total.memoryMetric, null);
  assert.strictEqual(await s.read(), a);
  s.previews.sharedAppIds = ['attached'];
  const showing = await s.read();
  assert.notEqual(showing.sampleId, a.sampleId, 'Lifecycle changes must invalidate a warm cache');
  assert.deepEqual(showing.sharedPreviewIds, ['attached']);
  s.defer(Promise.resolve([]));
  s.advance();
  assert.equal((await s.read({ panelOpen: true })).status, 'unavailable');
  s.defer(Promise.resolve([processRow(1, 0, 10, 42)]));
  s.advance();
  assert.equal((await s.read()).total.cpuPercent, null);
});
