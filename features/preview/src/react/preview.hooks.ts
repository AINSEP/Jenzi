import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import type { PreviewView } from '../contract.ts';
import type { PreviewHost } from './host.ts';

/** Reconcile on publication, saves and reconnects. The connection owns the view's export pins. */
export function usePreviewChanges(id: string, host: PreviewHost) {
  const [viewId] = useState(() => crypto.randomUUID());
  const [revision, setRevision] = useState(0);
  useEffect(() => host.subscribeChanges(id, viewId, () => setRevision(current => current + 1)), [host, id, viewId]);
  return { viewId, revision };
}

/** Reuse Jini's stale-response guard. Release earlier pins only after React replaces their frame. */
export function useLivePreview(id: string, { viewId, revision }: ReturnType<typeof usePreviewChanges>, host: PreviewHost, visible = true) {
  const render = useCallback(async ({ source }: { source: string }, { signal }: { signal: AbortSignal }) => {
    if (!source) return '';
    const view = await host.render(source, viewId, signal);
    return JSON.stringify(view);
  }, [host, viewId]);
  const preview = useDebouncedHtmlPreview({ source: revision ? id : '', render }, { revision: String(revision), delayMs: 300 });
  const view: PreviewView = preview.document ? JSON.parse(preview.document) : { artifact: null };
  const { leaseVersion } = view;
  const artifactKey = view.artifact?.key;
  useLayoutEffect(() => {
    if (leaseVersion !== undefined) {
      // A later successful acknowledgement or closing the view also releases this pin.
      void host.shown({ id, viewId, leaseVersion, visible }).catch(() => {});
    }
  }, [host, id, viewId, leaseVersion, artifactKey, visible]);
  const reportScope = { id, viewId, leaseVersion, revision: view.artifact?.revision };
  return { ...view, reportScope, error: preview.loading ? undefined : preview.error ?? view.error, updating: !revision || preview.loading };
}

/** Only the mounted React iframe can report errors for its offered revision. */
export function usePreviewErrors({ id, viewId, leaseVersion, revision }: ReturnType<typeof useLivePreview>['reportScope'], host: PreviewHost) {
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    if (leaseVersion === undefined || !revision) return;
    const receive = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (!source || event.source !== source) return;
      const { type, kind, message } = event.data ?? {};
      if (type !== host.runtimeEvent || (kind !== 'error' && kind !== 'unhandledrejection' && kind !== 'render')
        || typeof message !== 'string' || message.length > host.maxErrorLength) return;
      void host.report({ id, viewId, leaseVersion, revision, report: { kind, message } }).catch(() => {});
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [host, id, viewId, leaseVersion, revision]);
  return frame;
}
