import { collectProcessTreePids } from '@jini-ai/core/contracts/runtime';
import type { MemoryMetric, ResourceProcess } from '@jini-ai/core/contracts/site/contracts-resources';
import type { ProcessUsage } from '@jini-ai/core/contracts/site/platform-process';

type OwnedPreview = { appId: string; pid: number; identity: object; kind: 'metro' | 'server' };
export type MemoryPreviews = { sharedAppIds: readonly string[]; owned: readonly OwnedPreview[] };

type NativeProcess = { pid: number; type: string; serviceName?: string; creationTime: number;
  memory?: { workingSetSize: number; privateBytes?: number } };
type MemoryUsage = ProcessUsage & { memoryMetric: MemoryMetric; rawRssBytes: number };
type ProcessRole = 'main' | 'renderer' | 'gpu' | 'metro' | 'preview-server' | 'compiler' | 'network' | 'process';
type MemoryProcess = {
  pid: number; ppid: number; role: ProcessRole; memoryBytes: number | null; memoryMetric: MemoryMetric | null;
  cpuPercent: number | null; cpuWarning: boolean;
};
type Metrics = { memoryBytes: number | null; memoryMetric: MemoryMetric | null; cpuPercent: number | null;
  memoryWarning: boolean; cpuWarning: boolean };
type Availability = 'available' | 'unavailable';
type Group = Metrics & { appId: string | null; status: Availability; canStop: boolean; processes: readonly MemoryProcess[] };
export type MemorySnapshot = {
  status: Availability; sampleId: number; sampledAt: number; approximate: boolean;
  total: Metrics; groups: readonly Group[]; sharedPreviewIds: readonly string[];
};
export type MemoryReadRequest = { panelOpen: boolean };
export type ReadMemorySnapshot = (request?: MemoryReadRequest) => Promise<MemorySnapshot>;

type Ports = {
  desktopPid: number; platform: NodeJS.Platform; monotonicNow: () => number; wallNow: () => number;
  previews: () => MemoryPreviews;
  listUsage: () => Promise<readonly ProcessUsage[]>;
  electronMetrics: () => readonly NativeProcess[];
  readMemory: (usages: readonly ProcessUsage[], context: {
    electronMetrics: readonly NativeProcess[]; unchangedPids: ReadonlySet<number>;
  }) => Promise<readonly MemoryUsage[]>;
  memoryMetric: (input: { processes: readonly ResourceProcess[] }) => MemoryMetric;
};

type Members = { roots: OwnedPreview[]; pids: Set<number> };
type History = { at: number; rows: Map<number, { usage: ProcessUsage; identity?: object; createdAt?: number; high: boolean }> };

const memoryWarningBytes = 1_500_000_000;
const cpuWarningPercent = 80;
const counterValid = (value: number) => Number.isFinite(value) && value >= 0;
const privateBytesValid = (value: number) => Number.isSafeInteger(value) && value >= 0;
const approximateMetric = (metric: MemoryMetric | null) => metric === 'rss' || metric === 'mixed-rss';

function samePreviews(a: MemoryPreviews, b: MemoryPreviews) {
  return a.sharedAppIds.length === b.sharedAppIds.length && a.sharedAppIds.every(id => b.sharedAppIds.includes(id)) &&
    a.owned.length === b.owned.length && a.owned.every(({ appId, pid, identity, kind }) =>
      b.owned.some(row => row.appId === appId && row.pid === pid && row.identity === identity && row.kind === kind));
}

function treeFor(rows: readonly ProcessUsage[]) {
  return rows.map(({ pid, ppid }) => ({ pid, ppid, command: '' }));
}

function ownedRows(rows: readonly ProcessUsage[], desktopPid: number, platform: NodeJS.Platform) {
  if (!rows.some(row => row.pid === desktopPid)) return [];
  // listProcessUsage's transient direct OS probe is not app work. Cutting its edge also excludes its descendants.
  const probe = platform === 'win32' ? /^powershell(?:\.exe)?$/i : /^(?:ps|top)$/;
  const candidates = rows.filter(row => row.ppid !== desktopPid || !probe.test(row.name));
  const pids = new Set(collectProcessTreePids({ processes: treeFor(candidates), rootPids: [desktopPid] }));
  return candidates.filter(row => pids.has(row.pid));
}

function previewMembers(previews: MemoryPreviews, rows: readonly ProcessUsage[], inventory: readonly ProcessUsage[], desktopPid: number) {
  const owned = new Set(rows.map(row => row.pid));
  const observed = new Set(inventory.map(row => row.pid));
  const processes = treeFor(rows);
  const groups = new Map<string, Members>();
  const claims = new Map<number, OwnedPreview>();
  const uniqueRoots = new Map<number, OwnedPreview>();
  for (const preview of previews.owned) {
    if (preview.pid === desktopPid || uniqueRoots.has(preview.pid) || observed.has(preview.pid) && !owned.has(preview.pid)) continue;
    uniqueRoots.set(preview.pid, preview);
    if (!groups.has(preview.appId)) groups.set(preview.appId, { roots: [], pids: new Set() });
    groups.get(preview.appId)!.roots.push(preview);
  }
  for (const preview of uniqueRoots.values()) {
    if (!owned.has(preview.pid)) continue;
    const group = groups.get(preview.appId)!;
    // Cut other owned roots out of this traversal so their descendants follow their nearest owner.
    const branch = processes.filter(({ pid }) => pid === preview.pid || !uniqueRoots.has(pid));
    for (const pid of collectProcessTreePids({ processes: branch, rootPids: [preview.pid] })) {
      if (claims.has(pid)) continue;
      claims.set(pid, preview);
      group.pids.add(pid);
    }
  }
  return { groups, claims };
}

function subtotal(rows: readonly MemoryProcess[], complete: boolean, memoryMetric: Ports['memoryMetric']): Metrics {
  const measured = complete && rows.every(row => row.memoryBytes !== null);
  const memoryBytes = measured ? rows.reduce((bytes, row) => bytes + row.memoryBytes!, 0) : null;
  const memorySource = measured ? memoryMetric({ processes: rows.map(row => ({
    pid: row.pid, ppid: row.ppid, role: 'process', name: '', rssBytes: row.memoryBytes!,
    memoryMetric: row.memoryMetric!, cpuPercent: row.cpuPercent, cpuWarning: row.cpuWarning,
  })) }) : null;
  return { memoryBytes, memoryMetric: memorySource,
    cpuPercent: complete && rows.every(row => row.cpuPercent !== null) ? rows.reduce((sum, row) => sum + row.cpuPercent!, 0) : null,
    memoryWarning: memoryBytes !== null && memoryBytes >= memoryWarningBytes,
    cpuWarning: rows.some(row => row.cpuWarning),
  };
}

/** A pull-only policy over Jini's process tree and memory readings. All readers share the same object per sample. */
export function createMemorySnapshotReader(ports: Ports): ReadMemorySnapshot {
  const activeInterval = ports.platform === 'win32' ? 10_000 : 5_000;
  let history: History = { at: 0, rows: new Map() };
  let latest: { snapshot: MemorySnapshot; previews: MemoryPreviews; at: number } | undefined;
  let inFlight: Promise<MemorySnapshot> | undefined;
  let sampleId = 0;

  async function sample(previews: MemoryPreviews) {
    let rows: MemoryProcess[] = [];
    let membership = previewMembers(previews, [], [], ports.desktopPid);
    const next: History = { at: ports.monotonicNow(), rows: new Map() };
    const sampledAt = ports.wallNow();
    try {
      const inventory = await ports.listUsage();
      next.at = ports.monotonicNow();
      const owned = ownedRows(inventory, ports.desktopPid, ports.platform);
      membership = previewMembers(previews, owned, inventory, ports.desktopPid);
      const electronMetrics = ports.electronMetrics();
      const native = new Map(electronMetrics.map(metric => [metric.pid, metric]));
      const unchangedPids = new Set<number>();
      const cpu = new Map<number, { cpuPercent: number | null; cpuWarning: boolean }>();
      for (const usage of owned) {
        const identity = membership.claims.get(usage.pid)?.identity;
        const createdAt = native.get(usage.pid)?.creationTime;
        const previous = history.rows.get(usage.pid);
        const currentValid = counterValid(usage.cpuSeconds);
        const same = previous && previous.identity === identity && previous.createdAt === createdAt &&
          previous.usage.ppid === usage.ppid && previous.usage.name === usage.name &&
          currentValid && counterValid(previous.usage.cpuSeconds) && usage.cpuSeconds >= previous.usage.cpuSeconds;
        if (same) unchangedPids.add(usage.pid);
        const cpuPercent = same && next.at > history.at
          ? (usage.cpuSeconds - previous.usage.cpuSeconds) / (next.at - history.at) * 100_000 : null;
        const valid = cpuPercent === null || counterValid(cpuPercent) ? cpuPercent : null;
        const high = valid !== null && valid >= cpuWarningPercent;
        cpu.set(usage.pid, { cpuPercent: valid, cpuWarning: high && Boolean(previous?.high) });
        next.rows.set(usage.pid, { usage, identity, createdAt, high });
      }
      const measurements = await ports.readMemory(owned, { electronMetrics, unchangedPids });
      // A Metro can exit or be replaced while the native read is in flight. Never publish the old attribution.
      if (!samePreviews(previews, ports.previews())) throw new Error('Preview lifecycle changed during memory sampling');
      rows = measurements.map(row => {
        const preview = membership.claims.get(row.pid);
        const electron = native.get(row.pid);
        const role = row.pid === ports.desktopPid ? 'main' : row.pid === preview?.pid
          ? preview.kind === 'metro' ? 'metro' : 'preview-server'
          : electron?.type === 'Tab' ? 'renderer' : electron?.type === 'GPU' ? 'gpu'
          : electron?.serviceName === 'network.mojom.NetworkService' ? 'network'
          // Vite runs inside the desktop process; its compiler is a separate native child.
          : /^esbuild(\.exe)?$/i.test(row.name) ? 'compiler' : 'process';
        const memoryBytes = privateBytesValid(row.rssBytes) ? row.rssBytes : null;
        return { pid: row.pid, ppid: row.ppid, role, memoryBytes, memoryMetric: memoryBytes === null ? null : row.memoryMetric,
          ...cpu.get(row.pid)! };
      });
    } catch {
      // Do not leak native errors or keep history through failed samples.
      membership = previewMembers(ports.previews(), [], [], ports.desktopPid);
      next.rows.clear();
    }
    history = next;
    const available = rows.some(row => row.pid === ports.desktopPid);
    const app = rows.filter(row => !membership.claims.has(row.pid));
    const groups: Group[] = [{ appId: null, processes: app, canStop: false, status: available ? 'available' : 'unavailable',
      ...subtotal(app, available, ports.memoryMetric) }];
    for (const [appId, { pids, roots }] of membership.groups) {
      const processes = rows.filter(row => pids.has(row.pid));
      const complete = available && roots.every(root => processes.some(row => row.pid === root.pid));
      groups.push({ appId, processes, canStop: roots.some(root => root.kind === 'metro'),
        status: complete ? 'available' : 'unavailable', ...subtotal(processes, complete, ports.memoryMetric) });
    }
    const total = subtotal(rows, available && groups.every(group => group.status === 'available'), ports.memoryMetric);
    const snapshot: MemorySnapshot = { status: available ? 'available' : 'unavailable', sampleId: ++sampleId, sampledAt,
      approximate: groups.some(group => group.processes.some(row => approximateMetric(row.memoryMetric))),
      groups, total, sharedPreviewIds: [...new Set(ports.previews().sharedAppIds)].filter(id => !membership.groups.has(id)) };
    latest = { snapshot, previews, at: next.at };
    return snapshot;
  }

  return (request = { panelOpen: false }) => {
    if (inFlight) return inFlight;
    const previews = ports.previews();
    const interval = request.panelOpen || latest?.snapshot.status === 'unavailable' ? activeInterval : 60_000;
    if (latest && samePreviews(latest.previews, previews) && ports.monotonicNow() - latest.at < interval) {
      return Promise.resolve(latest.snapshot);
    }
    inFlight = sample(previews).finally(() => { inFlight = undefined; });
    return inFlight;
  };
}
