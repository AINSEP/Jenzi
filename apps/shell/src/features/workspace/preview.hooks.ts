import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import { invoke, shellWindowId } from '../../shared/api';
import { maxPreviewErrorLength, previewRuntimeEvent } from '../../shared/preview-errors.mjs';
import type { PreviewView } from '../../shared/contracts';

/** Reconcile on publication, saves and reconnects. The connection owns the view's export pins. */
export function usePreviewChanges(id: string) {
  const [viewId] = useState(() => crypto.randomUUID());
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const source = new EventSource('/api/preview/changes?' + new URLSearchParams({ app: id, view: viewId, window: shellWindowId() }));
    source.onmessage = () => setRevision((current) => current + 1);
    return () => source.close();
  }, [id, viewId]);
  return { viewId, revision };
}

/** Reuse Jini's stale-response guard. Release earlier pins only after React replaces their frame. */
export function useLivePreview(id: string, { viewId, revision }: ReturnType<typeof usePreviewChanges>, visible = true) {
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
      void invoke('workspace.preview_shown', { id, viewId, leaseVersion, visible }).catch(() => {});
    }
  }, [id, viewId, leaseVersion, artifactKey, visible]);
  const reportScope = { id, viewId, leaseVersion, revision: view.artifact?.revision };
  return { ...view, reportScope, error: preview.loading ? undefined : preview.error ?? view.error, updating: !revision || preview.loading };
}

/** Only the mounted React iframe can report errors for its offered revision. */
export function usePreviewErrors({ id, viewId, leaseVersion, revision }: ReturnType<typeof useLivePreview>['reportScope']) {
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    if (leaseVersion === undefined || !revision) return;
    const receive = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (!source || event.source !== source) return;
      const { type, kind, message } = event.data ?? {};
      if (type !== previewRuntimeEvent || (kind !== 'error' && kind !== 'unhandledrejection' && kind !== 'render')
        || typeof message !== 'string' || message.length > maxPreviewErrorLength) return;
      void invoke('workspace.preview_errors', { id, viewId, leaseVersion, revision, report: { kind, message } }).catch(() => {});
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [id, viewId, leaseVersion, revision]);
  return frame;
}
