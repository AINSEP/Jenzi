import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import { isWebFault, isWebReportKind, type PreviewRepairState, type PreviewRuntimeReport, type PreviewView } from '../contract.ts';
import type { PreviewHost, PreviewSourceChange } from './host.ts';

/** After this wait the owner is offered a retry. The request itself is left running: a slow build may still finish. */
const stalledAfterMs = 30_000;

type FaceAction = 'web' | 'mobile' | 'undo';
export type FaceControls = {
  missingFace?: 'web' | 'mobile'; canUndo: boolean; disabled: boolean;
  changeFace: (action: FaceAction) => Promise<void>;
};

export function useAddFace(controls: FaceControls, refreshApps: () => void, select: (face: 'web' | 'phone') => void) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const action = controls.canUndo ? 'undo' : controls.missingFace;
  async function add() {
    if (!action || adding || controls.disabled) return;
    setAdding(true);
    setError('');
    try {
      await controls.changeFace(action);
      refreshApps();
      if (action !== 'undo') select(action === 'mobile' ? 'phone' : 'web');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the app faces.');
    } finally { setAdding(false); }
  }
  const label = action === 'undo' ? 'Remove the added face' : action === 'web' ? '+ Add web face' : '+ Add phone face';
  return { available: !!action, label, add, adding, disabled: adding || controls.disabled, error };
}

/** Reconcile on publication, saves and reconnects. The connection owns the view's export pins. */
export function usePreviewChanges(id: string, host: PreviewHost) {
  const [viewId] = useState(() => crypto.randomUUID());
  const [revision, setRevision] = useState(0);
  const [sourceChange, setSourceChange] = useState<PreviewSourceChange>();
  useEffect(() => {
    // The lease can be live while its first stream update is delayed or lost.
    // Try the ordinary scoped render once, keeping the subscription for reconnects.
    const initial = setTimeout(() => setRevision(current => current || 1), 2500);
    const unsubscribe = host.subscribeChanges(id, viewId, source => {
      if (source) setSourceChange(previous => previous?.key === source.key ? previous : source);
      clearTimeout(initial);
      setRevision(current => current + 1);
    });
    return () => { clearTimeout(initial); unsubscribe(); };
  }, [host, id, viewId]);
  return { viewId, revision, sourceChange };
}

/** Reuse Jini's stale-response guard. Release earlier pins only after React replaces their frame. */
export function useLivePreview(id: string, { viewId, revision }: ReturnType<typeof usePreviewChanges>, host: PreviewHost, visible = true, phone = false) {
  // Jini's hook reports every failed request with one fixed sentence, so keep the host's reason here.
  const [failure, setFailure] = useState<string>();
  const retired = useRef(0);
  const render = useCallback(async ({ source }: { source: string }, { signal }: { signal: AbortSignal }) => {
    if (!source) return '';
    try {
      const view = await host.render(source, viewId, signal);
      // A new reply only counts this low after a server restart, so no earlier number retires it.
      if (!signal.aborted && view.leaseVersion && view.leaseVersion <= retired.current) retired.current = 0;
      return JSON.stringify(view);
    }
    catch (cause) {
      if (!signal.aborted) setFailure(host.renderFailure(cause));
      throw cause;
    }
  }, [host, viewId]);
  const [reentry, setReentry] = useState(0);
  const requestKey = `${revision}:${reentry}`;
  const preview = useDebouncedHtmlPreview({ source: revision ? id : '', render }, { revision: requestKey, delayMs: 300 });
  const [stalledKey, setStalledKey] = useState<string>();
  useEffect(() => {
    if (!preview.loading) return;
    const timer = setTimeout(() => setStalledKey(requestKey), stalledAfterMs);
    return () => clearTimeout(timer);
  }, [requestKey, preview.loading]);
  const stalled = preview.loading && stalledKey === requestKey;
  const view: PreviewView = preview.document ? JSON.parse(preview.document) : { artifact: null };
  const { leaseVersion } = view;
  const artifactKey = view.artifact?.key;
  const react = view.artifact !== null && 'html' in view.artifact;
  const [loadedKey, loaded] = useState<string>();
  const reactShown = useRef<number | undefined>(undefined);
  const wasVisible = useRef(visible);
  const [shown, setShown] = useState<{ version: number; phone: boolean }>();
  const [saveError, setSaveError] = useState<{ version: number; message?: string }>();
  useLayoutEffect(() => {
    if (visible && !wasVisible.current && retired.current) setReentry(value => value + 1);
    wasVisible.current = visible;
  }, [visible]);
  useLayoutEffect(() => {
    if (leaseVersion === undefined) return;
    if (react && !phone) {
      if (visible) {
        if (loadedKey !== artifactKey || leaseVersion <= retired.current) return;
        reactShown.current = leaseVersion;
      } else {
        if (reactShown.current === undefined) return;
        reactShown.current = undefined;
        retired.current = leaseVersion;
      }
    }
    if (phone) {
      // A hide must follow the outgoing phone intent even while its reply is in flight.
      reactShown.current = leaseVersion;
      if (react) retired.current = leaseVersion;
    }
    let mounted = true;
    // Hiding is explicit. Unmount, reload and SSE disconnect don't revoke intent.
    void host.shown({ id, viewId, leaseVersion, visible, phone }).then(result => {
      if (!mounted) return;
      setShown(visible || phone ? { version: leaseVersion, phone } : undefined);
      if (react && visible) setSaveError({ version: leaseVersion, message: result.error });
    }).catch(() => {});
    return () => { mounted = false; };
  }, [host, id, viewId, leaseVersion, artifactKey, visible, phone, react, loadedKey]);
  const reportScope = { id, viewId, leaseVersion, revision: view.artifact?.revision, artifactKey, serverOrigin: view.serverOrigin };
  const requestFailed = !preview.loading && preview.error !== null;
  const checkpointError = saveError?.version === leaseVersion ? saveError?.message : undefined;
  return { ...view, reportScope, shown: shown?.phone === phone ? shown : undefined, loaded, error: preview.loading ? undefined : requestFailed ? failure
      // The download panel says why nothing is shown yet.
      : view.needsExpoSdkToShow ? undefined : view.error ?? checkpointError,
    /** Present while the last request failed or has gone unanswered. A build error is repaired in the source instead. */
    retry: requestFailed || stalled ? () => setReentry(value => value + 1) : undefined,
    setupPending: !preview.document, updating: !revision || preview.loading };
}

function runtimeReport(data: MessageEvent['data'], host: PreviewHost): PreviewRuntimeReport | undefined {
  const { type, kind, message, stack } = data ?? {};
  if (type !== host.runtimeEvent || !isWebReportKind(kind)
    || (stack !== undefined && (typeof stack !== 'string' || stack.length > 1024))
    || typeof message !== 'string' || message.length > host.maxErrorLength) return;
  return { kind, message, stack };
}

async function deliverPreviewReport(host: PreviewHost, input: Parameters<PreviewHost['report']>[0],
  stillShown: () => boolean, onReport?: () => void) {
  try {
    let leaseVersion = input.leaseVersion;
    let reply = await host.report(input);
    while (reply.status === 'retry') {
      if (!stillShown()) return;
      // Only retry an explicit lease refusal. An interrupted response could have already stored the report.
      if (reply.leaseVersion <= leaseVersion) return host.reportFailure();
      leaseVersion = reply.leaseVersion;
      reply = await host.report({ ...input, leaseVersion });
    }
    if (reply.status === 'accepted' && isWebFault(input.report.kind) && stillShown()) onReport?.();
  } catch {
    host.reportFailure();
  }
}

/** Only the mounted preview iframe can report errors for its offered build. */
export function usePreviewErrors({ id, viewId, leaseVersion, revision, artifactKey }: ReturnType<typeof useLivePreview>['reportScope'], host: PreviewHost, onReport?: () => void) {
  const frame = useRef<HTMLIFrameElement>(null);
  const visibleBuild = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    visibleBuild.current = artifactKey;
    return () => { visibleBuild.current = undefined; };
  }, [id, viewId, artifactKey]);
  useLayoutEffect(() => {
    if (leaseVersion === undefined || !revision || !artifactKey) return;
    const receive = (event: MessageEvent) => {
      const shown = frame.current;
      const source = shown?.contentWindow;
      if (!source || event.source !== source) return;
      const report = runtimeReport(event.data, host);
      if (!report) return;
      const stillShown = () => frame.current === shown && visibleBuild.current === artifactKey && !shown.closest('[hidden]');
      void deliverPreviewReport(host, { id, viewId, leaseVersion, revision, artifactKey, report }, stillShown, onReport);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [host, id, viewId, leaseVersion, revision, artifactKey, onReport]);
  return frame;
}

export function usePreviewRepair(visible: boolean, preview: ReturnType<typeof useLivePreview>, host: PreviewHost) {
  const { id, viewId, leaseVersion } = preview.reportScope;
  const key = preview.artifact?.key;
  const [loadedKey, setLoadedKey] = useState<string>();
  const [observedKey, setObservedKey] = useState<string>();
  const [change, setChange] = useState(0);
  const [result, setResult] = useState<{ shown: typeof preview.shown; state: PreviewRepairState }>();
  const refresh = useCallback(() => setChange(value => value + 1), []);
  useEffect(() => {
    if (!visible || !key || loadedKey !== key || observedKey === key) return;
    // A load is not a healthy app. Give startup reports a bounded opportunity to arrive.
    const timer = setTimeout(() => setObservedKey(key), 850);
    return () => clearTimeout(timer);
  }, [visible, key, loadedKey, observedKey]);
  useEffect(() => {
    if (!visible || leaseVersion === undefined || preview.shown?.version !== leaseVersion) return;
    const abort = new AbortController();
    void host.repairState({ id, viewId, leaseVersion, observed: key && observedKey === key ? true : undefined }, abort.signal)
      .then(state => { if (!abort.signal.aborted) setResult({ shown: preview.shown, state }); }).catch(() => {});
    return () => abort.abort();
  }, [visible, host, id, viewId, leaseVersion, preview.shown, change, key, observedKey]);
  return { state: visible && preview.shown?.version === leaseVersion && result?.shown === preview.shown ? result?.state : undefined, refresh, loaded: setLoadedKey };
}
