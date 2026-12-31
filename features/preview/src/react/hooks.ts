import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { copyToClipboard } from '@jini-ai/ui';
import { buildSrcDoc } from '@jini-ai/ui/renderers';
import type { BuildTarget } from '../expo-readiness.ts';
import type { CloudBuild, PreviewApp, PreviewHost, PreviewKind } from './host.ts';
import { type FaceControls, useAddFace, useLivePreview, usePreviewChanges, usePreviewErrors, usePreviewRepair } from './preview.hooks';
import type { usePreviewWindow } from './preview-window.hooks';

export type WorkspacePreviewInput = {
  faceControls: FaceControls; refreshApps: () => void;
  app: PreviewApp; active: boolean; platform: PreviewApp['platform']; phonePrompted: boolean; showPreview: () => void;
  host: PreviewHost; connection: ReturnType<typeof usePreviewChanges>; previewWindow: ReturnType<typeof usePreviewWindow>;
  onRepair: (viewId: string, offer: string) => Promise<void>;
  /** The workspace's rebuild action, shown in the Preview toolbar when there is something to build. */
  refresh?: { disabled: boolean; run: () => void };
};

/** The "Run on device" dialog: simulator instructions with the command to copy. */
export function useRunOnDevice() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  return { open, copied, show: () => { setCopied(false); setOpen(true); }, close: () => setOpen(false),
    copy: (text: string) => void copyToClipboard({ text }).then(setCopied) };
}

export type PreviewFace = 'web' | 'phone';

/**
 * Which face Preview shows, by the app's kind: Web shows the page, Mobile the phone QR, and Both
 * a Web | Phone switch that opens on Web. An agent's "open Phone" landing starts Both on Phone.
 */
export function usePreviewFace(app: PreviewApp, host: PreviewHost, prompted = false) {
  const kind: PreviewKind = host.appKind(app);
  const [picked, setPicked] = useState<{ id: string; prompted: boolean; face: PreviewFace }>();
  const chosen = picked?.id === app.id && picked.prompted === prompted ? picked.face : prompted ? 'phone' : 'web';
  const face: PreviewFace = kind === 'mobile' ? 'phone' : kind === 'web' ? 'web' : chosen;
  return { kind, face, select: (next: PreviewFace) => setPicked({ id: app.id, prompted, face: next }) };
}

export function useWorkspacePreviewState({ app, active, faceControls, refreshApps, phonePrompted, showPreview, connection, previewWindow, host, onRepair }: WorkspacePreviewInput) {
  const poppedOut = previewWindow.appId === app.id;
  const face = usePreviewFace(app, host, phonePrompted);
  const addFace = useAddFace(faceControls, refreshApps, face.select);
  const phoneVisible = active && !poppedOut && face.face === 'phone';
  const webVisible = active && !poppedOut && face.face === 'web';
  const preview = useLivePreview(app.id, connection, host, webVisible, phoneVisible);
  const repair = usePreviewRepair(webVisible || phoneVisible, preview, host);
  const [skipped, setSkipped] = useState<string>();
  const [repairError, setRepairError] = useState<{ offer: string; message: string }>();
  const sending = useRef(false);
  const [sendingRepair, setSendingRepair] = useState(false);
  const offer = repair.state?.offer;
  async function submitRepair() {
    if (!offer || sending.current) return;
    sending.current = true;
    setSendingRepair(true);
    setRepairError(undefined);
    try { await onRepair(connection.viewId, offer); }
    catch (error) { setRepairError({ offer, message: (error as Error).message }); }
    finally { sending.current = false; setSendingRepair(false); repair.refresh(); }
  }
  const wasPoppedOut = useRef(poppedOut);
  const popoutButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const returning = wasPoppedOut.current && !poppedOut;
    wasPoppedOut.current = poppedOut;
    if (!returning) return;
    showPreview();
    const frame = requestAnimationFrame(() => popoutButton.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [poppedOut, showPreview]);
  return { poppedOut, face, addFace, preview, webVisible, repair, offer, skipped, setSkipped, repairError, sendingRepair, submitRepair, popoutButton };
}

export function usePreviewFrame({ artifact, reportScope, host, onReport }: {
  artifact: ReturnType<typeof useLivePreview>['artifact']; reportScope: ReturnType<typeof useLivePreview>['reportScope'];
  host: PreviewHost; onReport?: () => void;
}) {
  const errorFrame = usePreviewErrors(reportScope, host, onReport);
  const [storageFailure, setStorageFailure] = useState<string>();
  useLayoutEffect(() => {
    if (!artifact?.key) return;
    return host.bindStorage(reportScope.id, () => [errorFrame.current], () => setStorageFailure(artifact.key));
  }, [host, reportScope.id, artifact?.key, errorFrame, reportScope.serverOrigin]);
  const html = artifact && 'html' in artifact ? artifact.html : null;
  const connect = reportScope.serverOrigin ?? "'none'";
  const srcDoc = useMemo(() => html ? buildSrcDoc({ html }, {
    csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; connect-src " + connect,
  }) : null, [html, connect]);
  return { errorFrame, storageFailure, srcDoc };
}

export function useLivePreviewWindow({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const face = usePreviewFace(app, host);
  const preview = useLivePreview(app.id, usePreviewChanges(app.id, host), host, face.kind !== 'mobile');
  const [closeError, setCloseError] = useState('');
  useEffect(() => { document.title = `${app.name} — Preview`; }, [app.name]);

  async function returnToJenzi() {
    try {
      const desktop = host.desktop();
      if (desktop) await desktop.returnToJenzi();
      else {
        const { viewId, leaseVersion } = preview.reportScope;
        if (face.kind !== 'mobile' && leaseVersion !== undefined) {
          await host.shown({ id: app.id, viewId, leaseVersion, visible: false });
        }
        if (window.opener) {
          window.opener.focus();
          window.close();
        } else window.location.replace(host.workspacePath(app.id));
      }
    } catch (failure) { setCloseError((failure as Error).message); }
  }
  return { face, preview, closeError, returnToJenzi };
}

export function useExpoSection() {
  const [section, select] = useState('account');
  return { section, select };
}

/** Whether the Expo page's "What is Expo?" modal is open. */
export function useWhatIsExpo() {
  const [open, setOpen] = useState(false);
  return { open, show: () => setOpen(true), close: () => setOpen(false) };
}

export function useExpoPhonePage({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const preview = useLivePreview(app.id, usePreviewChanges(app.id, host), host, false);
  return { preview };
}

export function usePreviewEntry({ id, host }: { id: string; host: PreviewHost }) {
  const [app, setApp] = useState<PreviewApp>();
  const [error, setError] = useState(host.isAppId(id) ? '' : 'Invalid app ID.');
  useEffect(() => {
    if (!host.isAppId(id)) return;
    const controller = new AbortController();
    void host.listApps(controller.signal).then((apps) => {
      const match = apps.find((app) => app.id === id);
      if (match?.facesError) setError(match.facesError);
      else if (match) setApp(match);
      else setError('App not found.');
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [host, id]);
  return { app, error };
}

/** Starts an Expo cloud build after the owner confirms, and shows its status and link. */
function firstTestSuggestion(id: string) {
  const key = 'jenzi.test-suggestion.' + id;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, 'shown');
    return true;
  } catch { return false; } // Never interrupt build approval or repeat a suggestion if storage is unavailable.
}

export function useCloudBuild({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const [build, setBuild] = useState<CloudBuild>();
  const [target, setTarget] = useState<BuildTarget>({ platform: 'android', profile: 'development' });
  const [usage, setUsage] = useState<Awaited<ReturnType<PreviewHost['cloudBuildUsage']>>>();
  const [suggestTests, setSuggestTests] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const failure = (reason: unknown) => reason instanceof DOMException && reason.name === 'AbortError'
    ? '' : reason instanceof Error ? reason.message : 'The build did not start.';
  const initial = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    initial.current = abort;
    host.cloudBuildStatus(app.id, abort.signal)
      .then(reply => { if (!abort.signal.aborted) setBuild(reply.started ? reply : undefined); })
      .catch(reason => { if (!abort.signal.aborted) setError(failure(reason)); });
    return () => abort.abort();
  }, [app.id, host]);
  async function ask() {
    setChecked(false);
    setBusy(true);
    setError('');
    try {
      // Read the local count on every approval, including builds submitted from another window.
      const next = await host.cloudBuildUsage(app.id, AbortSignal.timeout(10_000));
      setSuggestTests(!next.hasTests && !next.pending && firstTestSuggestion(app.id));
      setUsage(next);
    } catch (reason) {
      setError(failure(reason));
    } finally { setBusy(false); }
  }
  async function start() {
    if (usage === undefined || busy || (usage.pending && !checked)) return;
    initial.current?.abort();
    setUsage(undefined);
    setBusy(true);
    setError('');
    try {
      setBuild(await host.startCloudBuild(app.id, new AbortController().signal, target, usage.pending));
    } catch (reason) {
      setError(failure(reason));
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    initial.current?.abort();
    setBusy(true);
    setError('');
    try {
      const reply = await host.cloudBuildStatus(app.id, new AbortController().signal);
      setBuild(reply.started ? reply : undefined);
    } catch (reason) {
      setError(failure(reason));
    } finally {
      setBusy(false);
    }
  }
  return { target, setTarget, build, usage, suggestTests, checked, setChecked, busy, error, ask, cancel: () => setUsage(undefined), start, refresh };
}
