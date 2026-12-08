import { app } from 'electron';
import { createMemorySnapshotReader, type MemoryPreviews } from '@jenzi/observability/server';
import { groupMemoryMetric, readDesktopMemory } from '@jini-ai/desktop-host/electron/memory-sampler';
import { listProcessUsage, sampleProcessPrivateMemory, type ProcessPrivateMemory } from '@jini-ai/platform/process';

/** Bind the Electron and OS ports once. The batched private probe is throttled independently of CPU reads. */
export function bindDesktopMemory(previews: () => MemoryPreviews) {
  let privateSample: ProcessPrivateMemory = { metric: 'unavailable', readings: [] };
  let lastPrivateAttempt = -Infinity;
  const platform = process.platform;
  return createMemorySnapshotReader({
    desktopPid: process.pid, platform, previews, wallNow: Date.now, monotonicNow: () => performance.now(),
    listUsage: listProcessUsage,
    electronMetrics: () => app.getAppMetrics(),
    memoryMetric: groupMemoryMetric,
    readMemory: (usages, { electronMetrics, unchangedPids }) => {
      privateSample = { ...privateSample, readings: privateSample.readings.filter(row => unchangedPids.has(row.pid)) };
      return readDesktopMemory({ usages, platform, electronMetrics: electronMetrics.flatMap(({ pid, memory }) => memory ? [{ pid, memory }] : []),
        samplePrivateMemory: platform === 'darwin' || platform === 'win32' ? async ({ pids }) => {
          const now = performance.now();
          if (now - lastPrivateAttempt >= 60_000) {
            lastPrivateAttempt = now;
            privateSample = { metric: 'unavailable', readings: [] };
            privateSample = await sampleProcessPrivateMemory({ pids, platform });
          }
          return privateSample;
        } : undefined });
    },
  });
}
