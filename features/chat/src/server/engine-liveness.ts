import type { ProcessUsage } from '@jini-ai/core/contracts/site/platform-process';
import { listProcessUsage } from '@jini-ai/platform/process';

type CpuUsage = Pick<ProcessUsage, 'pid' | 'ppid' | 'cpuSeconds'>;

/** Total CPU time of the engine and its descendants, in milliseconds. */
export function treeCpuMs(rows: readonly CpuUsage[], rootPid: number): number {
  const members = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) if (!members.has(row.pid) && members.has(row.ppid)) { members.add(row.pid); grew = true; }
  }
  return rows.filter(row => members.has(row.pid)).reduce((sum, row) => sum + Math.round(row.cpuSeconds * 1000), 0);
}

const sampleUsage = () => process.platform === 'win32' ? Promise.resolve([]) : listProcessUsage();

/**
 * An engine can stay silent for minutes while it composes one large tool call or thinks, yet it is
 * still working: its process (or a child it started) keeps using CPU. Each interval, if the engine
 * process tree used CPU since the last look, tell the run it made progress. A process that is hung
 * or blocked uses none, so the inactivity watchdog still ends that run. Where `ps` is unavailable
 * (Windows) this never reports progress, so the watchdog behaves as before.
 */
export function watchEngineLiveness({ pid, onProgress, sample = sampleUsage, intervalMs = 20_000, schedule = setInterval, clear = clearInterval }: {
  pid: number | undefined; onProgress: () => void; sample?: () => Promise<readonly CpuUsage[]>; intervalMs?: number;
  schedule?: (callback: () => void, ms: number) => unknown; clear?: (timer: never) => void;
}): () => void {
  if (pid === undefined) return () => {};
  let last: number | undefined;
  let busy = false;
  let stopped = false;
  const timer = schedule(() => {
    if (busy || stopped) return;
    busy = true;
    sample().then(rows => {
      // Clearing an interval cannot cancel a ps result already in flight when the engine exited.
      if (stopped || !rows.length) return;
      const now = treeCpuMs(rows, pid);
      if (last !== undefined && now > last) onProgress();
      last = now;
    }).catch(() => { /* no ps: no extra signal */ }).finally(() => { busy = false; });
  }, intervalMs);
  (timer as { unref?: () => void } | undefined)?.unref?.();
  return () => {
    if (stopped) return;
    stopped = true;
    clear(timer as never);
  };
}
