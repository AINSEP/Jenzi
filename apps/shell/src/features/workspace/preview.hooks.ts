import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import { invoke } from '../../shared/api';
import type { PreviewView } from '../../shared/contracts';

/** Reconcile on publication, saves and reconnects. The connection owns the view's export pins. */
export function usePreviewChanges(id: string) {
  const [viewId] = useState(() => crypto.randomUUID());
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const source = new EventSource(`/api/preview/changes?app=${encodeURIComponent(id)}&view=${viewId}`);
    source.onmessage = () => setRevision((current) => current + 1);
    return () => source.close();
  }, [id, viewId]);
  return { viewId, revision };
}

/** Reuse Jini's stale-response guard. Release earlier pins only after React replaces their frame. */
export function useLivePreview(id: string, { viewId, revision }: ReturnType<typeof usePreviewChanges>) {
  const render = useCallback(async ({ source }: { source: string }, { signal }: { signal: AbortSignal }) => {
    if (!source) return '';
    const view = await invoke('workspace.preview', { id: source, viewId }, signal);
    return JSON.stringify(view);
  }, [viewId]);
  const preview = useDebouncedHtmlPreview({ source: revision ? id : '', render }, { revision: String(revision), delayMs: 300 });
  const view: PreviewView = preview.document ? JSON.parse(preview.document) : { artifact: null };
  const { leaseVersion } = view;
  const artifactKey = view.artifact?.key;
  useLayoutEffect(() => {
    if (leaseVersion !== undefined) {
      // A later successful acknowledgement or closing the view also releases this pin.
      void invoke('workspace.preview_shown', { id, viewId, leaseVersion }).catch(() => {});
    }
  }, [id, viewId, leaseVersion, artifactKey]);
  return { ...view, error: preview.loading ? undefined : preview.error ?? view.error, updating: !revision || preview.loading };
}
