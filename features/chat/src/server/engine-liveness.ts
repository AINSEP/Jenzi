import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** `ps` CPU time: `M:SS.ss`, `H:MM:SS`, or `D-HH:MM:SS`, as milliseconds. */
export function parseCpuTime(text: string): number {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!match) return 0;
  const [, days = '0', hours = '0', minutes, seconds] = match;
  return Math.round((((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000);
}

/** Total CPU time of `rootPid` and every descendant, from `ps -A -o pid=,ppid=,cputime=` output. */
export function treeCpuMs(table: string, rootPid: number): number {
  const rows = table.split('\n').flatMap(line => {
    const [pid, ppid, cpu] = line.trim().split(/\s+/);
    return cpu && Number.isInteger(Number(pid)) ? [{ pid: Number(pid), ppid: Number(ppid), cpu: parseCpuTime(cpu) }] : [];
  });
  const members = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) if (!members.has(row.pid) && members.has(row.ppid)) { members.add(row.pid); grew = true; }
  }
  return rows.filter(row => members.has(row.pid)).reduce((sum, row) => sum + row.cpu, 0);
}

const psTable = async () => (await run('ps', ['-A', '-o', 'pid=,ppid=,cputime='], { maxBuffer: 8 * 1024 * 1024, timeout: 5_000 })).stdout;

/**
 * An engine can stay silent for minutes while it composes one large tool call or thinks, yet it is
 * still working: its process (or a child it started) keeps using CPU. Each interval, if the engine
 * process tree used CPU since the last look, tell the run it made progress. A process that is hung
 * or blocked uses none, so the inactivity watchdog still ends that run. Where `ps` is unavailable
 * (Windows) this never reports progress, so the watchdog behaves as before.
 */
export function watchEngineLiveness({ pid, onProgress, sample = psTable, intervalMs = 20_000, schedule = setInterval, clear = clearInterval }: {
  pid: number | undefined; onProgress: () => void; sample?: () => Promise<string>; intervalMs?: number;
  schedule?: (callback: () => void, ms: number) => unknown; clear?: (timer: never) => void;
}): () => void {
  if (pid === undefined) return () => {};
  let last: number | undefined;
  let busy = false;
  let stopped = false;
  const timer = schedule(() => {
    if (busy || stopped) return;
    busy = true;
    sample().then(table => {
      // Clearing an interval cannot cancel a ps result already in flight when the engine exited.
      if (stopped) return;
      const now = treeCpuMs(table, pid);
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
