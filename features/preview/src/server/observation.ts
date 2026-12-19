import type { PreviewObservation, PreviewRuntimeReport } from '../contract.ts';

type Shown = { version: number; visible: boolean; order: number; artifact: { revision?: string; key?: string; reportsErrors: boolean } };
type Row = PreviewRuntimeReport & { revision: string; key?: string };
type ObservationView = {
  id: string; windowId?: string; notify?: () => void; shown?: Shown;
  errors: Row[]; logs: Row[];
};

export function observePreview(views: Iterable<ObservationView>, id: string, windowId?: string, limit?: number): PreviewObservation {
  let latest: (Shown & Pick<ObservationView, 'errors' | 'logs'>) | undefined;
  for (const view of views) {
    if (view.id !== id || !view.notify || !view.shown?.visible || !view.shown.artifact.revision
      || (windowId !== undefined && view.windowId !== windowId)) continue;
    // Direct callers without a window can observe only an unambiguous view.
    if (latest && windowId === undefined) return { shownRevision: null, observed: false, runtimeErrors: [] };
    if (!latest || view.shown.order > latest.order) latest = { ...view.shown, errors: view.errors, logs: view.logs };
  }
  const shownRevision = latest?.artifact.revision ?? null;
  const observed = Boolean(latest?.artifact.reportsErrors);
  const current = (rows: Row[]) => rows.filter(row => row.revision === shownRevision && row.key === latest?.artifact.key)
    .map(({ kind, message, at, stack }) => ({ kind, message, ...(at && { at }), ...(stack && { stack }) }));
  return { shownRevision, observed, runtimeErrors: latest && observed ? current(latest.errors) : [],
    ...(limit && { logs: latest && observed ? current(latest.logs).slice(-limit) : [] }) };
}
