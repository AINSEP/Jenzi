import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RemixIcon, TabbedDialog, useFocusTrap } from '@jini-ai/ui';
import { createResourceStop, ResourceTable, useResourceReadings, type ResourceProcessRow, type ResourceReadingsPorts,
  type ResourceTableFormat, type ResourceTableGroup, type ResourceTableLabels } from '@jini-ai/ui/resource-monitor';
import type { MemorySnapshot } from '../server/memory-snapshot.ts';
import './memory-chip.css';

type App = { id: string; name: string };
type Reading = { snapshot: MemorySnapshot | null; pollIntervalMs: number };
type GroupMetrics = Pick<MemorySnapshot['total'], 'cpuPercent' | 'memoryWarning' | 'cpuWarning'> & {
  rssBytes: number | null; memoryMetric?: string;
};
type StopPreview = (id: string) => Promise<void>;

const labels: ResourceTableLabels = {
  caption: 'Resource use by app and preview', process: 'Process', pid: 'PID', memory: 'Memory', cpu: 'CPU', actions: 'Actions',
  unavailable: 'Unavailable',
};
const roleNames: Record<MemorySnapshot['groups'][number]['processes'][number]['role'], string> = {
  main: 'Main process', renderer: 'Renderer', gpu: 'GPU', metro: 'Metro', 'preview-server': 'Preview server', process: 'Process',
};

const decimalGB = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;
const isApproximate = (metric: string | null | undefined) => metric === 'rss' || metric === 'mixed-rss';
function warnings(metrics?: { memoryWarning: boolean; cpuWarning: boolean }) {
  return [metrics?.memoryWarning && 'Memory use is high', metrics?.cpuWarning && 'CPU use has stayed high'].filter(Boolean).join(' · ');
}

const format: ResourceTableFormat<GroupMetrics, ResourceProcessRow> = {
  memory: ({ bytes, reading }) => `${isApproximate(reading.memoryMetric) ? '~' : ''}${
    bytes >= 100_000_000 ? decimalGB(bytes) : `${Math.round(bytes / 1_000_000)} MB`}`,
  cpu: ({ percent }) => `${percent.toFixed(0)}%`,
  warning: ({ metrics }) => warnings(metrics),
  // The owner snapshot intentionally carries roles, not executable names or command lines.
  role: () => '',
};
const tableClasses = { visuallyHidden: 'jini-sr-only' };

function memoryGroups(snapshot: MemorySnapshot | null, apps: readonly App[], canStop: boolean, pendingId: string | null) {
  const names = new Map(apps.map(app => [app.id, app.name]));
  const groups: ResourceTableGroup<GroupMetrics, ResourceProcessRow>[] = [{ id: 'app', title: 'App', processes: [], stop: null }];
  for (const group of snapshot?.groups ?? []) {
    const { appId } = group;
    const row = {
      id: appId ?? 'app', title: appId ? names.get(appId) ?? 'Preview' : 'App',
      metrics: { rssBytes: group.memoryBytes, memoryMetric: group.memoryMetric ?? undefined, cpuPercent: group.cpuPercent,
        memoryWarning: group.memoryWarning, cpuWarning: group.cpuWarning },
      processes: group.processes.map(({ pid, role, memoryMetric, memoryBytes, cpuPercent }) => ({
        pid, role, memoryMetric: memoryMetric ?? undefined, rssBytes: memoryBytes, name: roleNames[role], cpuPercent })),
      stop: appId && canStop && group.canStop ? { label: pendingId === appId ? 'Stopping…' : 'Stop', disabled: pendingId !== null } : null,
    };
    if (appId === null) groups[0] = row;
    else groups.push(row);
  }
  for (const id of snapshot?.sharedPreviewIds ?? []) {
    groups.push({ id, title: `${names.get(id) ?? 'Preview'} · Shared with Jenzi`, processes: [], stop: null });
  }
  return groups;
}

function MemoryDialog({ apps, snapshot, total, pendingId, stopError, onStop, onClose }: {
  apps: readonly App[]; snapshot: MemorySnapshot | null; total: string | null; pendingId: string | null;
  stopError: boolean; onStop?: (id: string) => void; onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  useFocusTrap({ containerRef });
  // Let Jini's trap record the opener, then move focus into the dialog.
  const focusClose = () => containerRef.current?.querySelector<HTMLButtonElement>('.jini-tabbed-dialog-close')?.focus();
  useEffect(focusClose, []);
  const groups = memoryGroups(snapshot, apps, !!onStop, pendingId);
  const projects = groups.filter(group => group.stop && !group.stop.disabled).map(({ id }) => ({ id, status: 'running' }));
  const stop = createResourceStop({ projects, power: { toggle({ id }) { focusClose(); onStop?.(id); } } });
  return <div ref={containerRef}><TabbedDialog onClose={onClose} fullscreenEnabled={false} className="jenzi-memory-dialog"
    dialogAriaLabelledBy="jenzi-memory-title" tabs={[{ id: 'memory', label: 'Memory', title: 'Memory', panel: <>
      <p className="jenzi-memory-total">Total memory: {total ?? 'Unavailable'}</p>
      {stopError && <p className="jenzi-memory-error" role="alert">Jenzi could not stop that preview. Try again.</p>}
      <ResourceTable groups={groups} labels={labels} format={format} classNames={tableClasses} onStop={stop} />
      <p className="jenzi-memory-note">CPU is shown as a percentage of one core.{snapshot?.approximate && ' A ~ marks an estimate.'}</p>
    </> }]} /></div>;
}

/** One pull hook feeds both views. Only the phone preview's normal teardown can mutate state. */
export function MemoryChip({ apps, ports, stopPreview }: {
  apps: readonly App[]; ports: ResourceReadingsPorts<Reading>; stopPreview?: StopPreview;
}) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [stopError, setStopError] = useState(false);
  const reading = useResourceReadings({ panelOpen: open, ports }, { refreshKey: String(refresh) });
  const snapshot = reading?.snapshot ?? null;
  const bytes = snapshot?.status === 'available' ? snapshot.total.memoryBytes : null;
  const amount = bytes === null ? null : decimalGB(bytes);
  const total = amount && `${snapshot?.approximate ? '~' : ''}${amount}`;
  const warning = warnings({ memoryWarning: snapshot?.groups.some(group => group.memoryWarning) ?? false,
    cpuWarning: snapshot?.groups.some(group => group.cpuWarning) ?? false });
  const label = amount ? `Memory in use: ${snapshot?.approximate ? 'about ' : ''}${amount}` : 'Memory unavailable';
  const tip = `${label}${warning ? ` · ${warning}` : ''}`;

  async function stop(id: string) {
    if (!stopPreview || pending.current !== null) return;
    pending.current = id;
    setPendingId(id);
    setStopError(false);
    try { await stopPreview(id); }
    catch { setStopError(true); }
    finally {
      setRefresh(value => value + 1);
      pending.current = null;
      setPendingId(null);
    }
  }

  return <>
    <button type="button" className="jenzi-page-button jenzi-memory-chip jini-tooltip" data-tooltip={tip}
      data-tooltip-placement="bottom" aria-label={`${tip}. Open details.`} aria-haspopup="dialog" aria-expanded={open}
      onClick={event => { event.currentTarget.focus(); setOpen(true); }}>
      <RemixIcon name="cpu-line" size={14} />{total ?? 'Memory —'}
      {warning && <span className="jenzi-memory-warning-dot" aria-hidden="true" />}
    </button>
    {open && createPortal(<MemoryDialog apps={apps} snapshot={snapshot} total={total} pendingId={pendingId}
      stopError={stopError} onStop={stopPreview ? id => { void stop(id); } : undefined} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
