import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import type { PreviewRepairState, PreviewView } from '../contract.ts';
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
  const [shownVersion, setShownVersion] = useState<number>();
  useLayoutEffect(() => {
    if (leaseVersion !== undefined) {
      let mounted = true;
      // A later successful acknowledgement or closing the view also releases this pin.
      void host.shown({ id, viewId, leaseVersion, visible }).then(() => {
        if (mounted) setShownVersion(visible ? leaseVersion : undefined);
      }).catch(() => {});
      return () => { mounted = false; };
    }
  }, [host, id, viewId, leaseVersion, artifactKey, visible]);
  const reportScope = { id, viewId, leaseVersion, revision: view.artifact?.revision };
  return { ...view, reportScope, shownVersion, error: preview.loading ? undefined : preview.error ?? view.error, updating: !revision || preview.loading };
}

/** Only the mounted React iframe can report errors for its offered revision. */
export function usePreviewErrors({ id, viewId, leaseVersion, revision }: ReturnType<typeof useLivePreview>['reportScope'], host: PreviewHost, onReport?: () => void) {
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    if (leaseVersion === undefined || !revision) return;
    const receive = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (!source || event.source !== source) return;
      const { type, kind, message } = event.data ?? {};
      if (type !== host.runtimeEvent || (kind !== 'error' && kind !== 'unhandledrejection' && kind !== 'render')
        || typeof message !== 'string' || message.length > host.maxErrorLength) return;
      void host.report({ id, viewId, leaseVersion, revision, report: { kind, message } }).then(onReport).catch(() => {});
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [host, id, viewId, leaseVersion, revision, onReport]);
  return frame;
}

export function usePreviewRepair(visible: boolean, preview: ReturnType<typeof useLivePreview>, host: PreviewHost) {
  const { id, viewId, leaseVersion } = preview.reportScope;
  const key = preview.artifact?.key;
  const [loadedKey, setLoadedKey] = useState<string>();
  const [observedKey, setObservedKey] = useState<string>();
  const [change, setChange] = useState(0);
  const [result, setResult] = useState<{ version: number; state: PreviewRepairState }>();
  const refresh = useCallback(() => setChange(value => value + 1), []);
  useEffect(() => {
    if (!visible || !key || loadedKey !== key || observedKey === key) return;
    // A load is not a healthy app. Give startup reports a bounded opportunity to arrive.
    const timer = setTimeout(() => setObservedKey(key), 850);
    return () => clearTimeout(timer);
  }, [visible, key, loadedKey, observedKey]);
  useEffect(() => {
    if (!visible || leaseVersion === undefined || preview.shownVersion !== leaseVersion) return;
    const abort = new AbortController();
    void host.repairState({ id, viewId, leaseVersion, observed: key && observedKey === key ? true : undefined }, abort.signal)
      .then(state => { if (!abort.signal.aborted) setResult({ version: leaseVersion, state }); }).catch(() => {});
    return () => abort.abort();
  }, [visible, host, id, viewId, leaseVersion, preview.shownVersion, change, key, observedKey]);
  return { state: visible && result?.version === leaseVersion ? result?.state : undefined, refresh, loaded: setLoadedKey };
}
