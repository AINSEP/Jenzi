import type { PreviewObservation, PreviewRuntimeReport } from '../contract.ts';

type Shown = { version: number; visible: boolean; order: number; artifact: { revision?: string; reportsErrors: boolean } };
type ObservationView = {
  id: string; windowId?: string; notify?: () => void; shown?: Shown;
  errors: (PreviewRuntimeReport & { revision: string })[];
};

export function observePreview(views: Iterable<ObservationView>, id: string, windowId?: string): PreviewObservation {
  let latest: (Shown & Pick<ObservationView, 'errors'>) | undefined;
  for (const view of views) {
    if (view.id !== id || !view.notify || !view.shown?.visible || !view.shown.artifact.revision
      || (windowId !== undefined && view.windowId !== windowId)) continue;
    // Direct callers without a window can observe only an unambiguous view.
    if (latest && windowId === undefined) return { shownRevision: null, observed: false, runtimeErrors: [] };
    if (!latest || view.shown.order > latest.order) latest = { ...view.shown, errors: view.errors };
  }
  const shownRevision = latest?.artifact.revision ?? null;
  const observed = Boolean(latest?.artifact.reportsErrors);
  return { shownRevision, observed, runtimeErrors: latest && observed
    ? latest.errors.filter(row => row.revision === shownRevision).map(({ kind, message }) => ({ kind, message }))
    : [] };
}
