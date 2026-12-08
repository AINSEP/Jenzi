import { PhonePreview } from './phone-preview';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { buildSrcDoc } from '@jini-ai/ui/renderers';
import { Button, IconButton, Notice } from '@jini-ai/ui-kit/react';
import type { PreviewApp, PreviewHost } from './host.ts';
import { useLivePreview, usePreviewChanges, usePreviewErrors, usePreviewRepair } from './preview.hooks';
import { ExpoDownloadApproval } from './expo-approval';
import type { usePreviewWindow } from './preview-window.hooks';

const popoutLabel = 'Open preview in its own window';

export function useWorkspacePreview({ app, active, platform, phonePrompted, showPreview, connection, previewWindow, host, onRepair }: {
  app: PreviewApp; active: boolean; platform: PreviewApp['platform']; phonePrompted: boolean; showPreview: () => void;
  host: PreviewHost; connection: ReturnType<typeof usePreviewChanges>; previewWindow: ReturnType<typeof usePreviewWindow>;
  onRepair: (viewId: string, offer: string) => Promise<void>;
}) {
  const poppedOut = previewWindow.appId === app.id;
  const preview = useLivePreview(app.id, connection, host, active && !poppedOut);
  const reactWorkspace = !poppedOut && platform === 'react';
  const repair = usePreviewRepair(active && !poppedOut && platform !== 'linked', preview, host);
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

  const pane = (
    <div className="workbench-body preview-pane" role="tabpanel" aria-label="Preview" hidden={!active}>
      <header className="preview-toolbar">
        <PreviewStatus updating={preview.updating} />
        {!poppedOut && <IconButton ref={popoutButton} label={popoutLabel} variant="ghost"
          className="jini-tooltip" attrs={{ 'data-tooltip': popoutLabel, 'data-tooltip-placement': 'left' }}
          onPress={() => void previewWindow.open({ ...app, platform })}>
          <RemixIcon name="external-link-line" size={18} />
        </IconButton>}
      </header>
      {repair.state?.diagnostic && (offer !== skipped || repair.state.outcome) ? <Notice tone="danger" className="preview-error page-error">
          <strong>{offer ? 'Try a fix with Jenzi?' : repair.state.outcome === 'running' ? 'Repair in progress' : 'Preview repair stopped'}</strong>
          <p>{repair.state.diagnostic}</p>
          {offer ? <div className="jenzi-agy-approval-actions">
            <Button variant="secondary" agentHandle={false} disabled={sendingRepair} onPress={() => setSkipped(offer)}>Skip</Button>
            <Button agentHandle={false} disabled={sendingRepair} onPress={() => void submitRepair()}>Fix it</Button>
          </div> : repair.state.outcome === 'stopped' && <p>This failure has had one repair attempt. Change source to try again.</p>}
          {repairError?.offer === offer && <p>{repairError?.message}</p>}
        </Notice> : <PreviewError error={previewWindow.error || preview.error || repair.state?.diagnostic} />}
      {!repair.state?.diagnostic && repair.state?.outcome === 'running' && <Notice>Repair in progress…</Notice>}
      {!repair.state?.diagnostic && repair.state?.outcome === 'unverified' && <Notice>Repair finished. The current preview has not been verified.</Notice>}
      {active && !poppedOut && preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
      {active && (!poppedOut || phonePrompted) && (app.platform === 'expo' || app.platform === 'linked') &&
        <PhonePreview startPhone={host.startPhone} key={app.id} id={app.id} standalone={app.platform === 'expo'}
          needsExpoSdk={preview.needsExpoSdk} prompted={phonePrompted} />}
      {poppedOut ? <PaneEmpty icon="external-link-line">
        <p>Preview is open in its own window.</p>
        <Button variant="secondary" onPress={() => void previewWindow.bringBack()}>Bring preview back</Button>
      </PaneEmpty> : app.platform !== 'expo' && <PreviewFrame host={host} {...preview} platform={platform}
        onReport={reactWorkspace ? repair.refresh : undefined} onLoad={reactWorkspace ? repair.loaded : undefined}
        empty="Build an app to see a preview." />}
    </div>
  );
  return { pane, updating: preview.updating };
}

type Model = ReturnType<typeof useLivePreview>;

export function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><div>{children}</div></div>;
}

export function PreviewFrame({ artifact, updating, reportScope, loaded, empty, host, platform, onReport, onLoad }: Pick<Model, 'artifact' | 'updating' | 'reportScope' | 'loaded'> & {
  empty: string; host: PreviewHost; platform: PreviewApp['platform']; onReport?: () => void; onLoad?: (key: string) => void;
}) {
  const errorFrame = usePreviewErrors(reportScope, host, onReport);
  const [storageFailure, setStorageFailure] = useState<string>();
  useLayoutEffect(() => {
    if (!artifact?.key) return;
    return host.bindStorage(reportScope.id, () => [errorFrame.current], () => setStorageFailure(artifact.key));
  }, [host, reportScope.id, artifact?.key, errorFrame]);
  const storageStatus = artifact && storageFailure === artifact.key
    ? <PreviewError error="Preview couldn’t save app data in this browser profile." /> : null;
  const html = artifact && 'html' in artifact ? artifact.html : null;
  const srcDoc = useMemo(() => html ? buildSrcDoc({ html }, {
    csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
  }) : null, [html]);
  if (artifact && 'expoUrl' in artifact && artifact.webUrl) {
    return <div className="preview-render linked-preview" data-revision={artifact.revision}>
      {storageStatus}
      <div className="linked-preview-info">
        <span>Shared revision <code title={artifact.revision}>{artifact.revision?.slice(0, 10)}</code></span>
        <details><summary>Open on simulator/device</summary>
          <p>From the project’s Files directory, install the locked npm batch, then run this with an installed iOS simulator runtime. The preview must stay open to supply the local task API.</p>
          <code>{artifact.nativeCommand}</code>
        </details>
      </div>
      <section aria-label="React web preview" className="linked-pane">
        <div className="linked-pane-label">React web preview</div>
        <iframe ref={errorFrame} key={artifact.key + '-web'} title="React web preview" src={artifact.webUrl} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer"/>
      </section>
    </div>;
  }
  return <div className="preview-render">
    {storageStatus}
    {artifact && srcDoc ? <iframe ref={errorFrame} key={artifact.key} title={platform === 'vue' ? 'Vue app preview' : 'React app preview'} srcDoc={srcDoc} onLoad={() => {
      loaded(artifact.key);
      onLoad?.(artifact.key);
    }}
      sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" />
      : <PaneEmpty icon="window-line">{updating ? 'Preparing preview…' : empty}</PaneEmpty>}
  </div>;
}

export function PreviewStatus({ updating }: Pick<Model, 'updating'>) {
  return <span role="status" className="preview-status">{updating ? 'Updating…' : ''}</span>;
}

export function PreviewError({ error }: { error?: string }) {
  return error ? <p role="alert" className="preview-error page-error">{error}</p> : null;
}

function LivePreviewWindow({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const preview = useLivePreview(app.id, usePreviewChanges(app.id, host), host, app.platform !== 'expo');
  const [closeError, setCloseError] = useState('');
  useEffect(() => { document.title = `${app.name} — Preview`; }, [app.name]);

  async function returnToJenzi() {
    try {
      const desktop = host.desktop();
      if (desktop) await desktop.returnToJenzi();
      else {
        const { viewId, leaseVersion } = preview.reportScope;
        if (app.platform !== 'expo' && leaseVersion !== undefined) {
          await host.shown({ id: app.id, viewId, leaseVersion, visible: false });
        }
        if (window.opener) {
          window.opener.focus();
          window.close();
        } else window.location.replace(host.workspacePath(app.id));
      }
    } catch (failure) { setCloseError((failure as Error).message); }
  }
  return <main className="live-preview-window">
    <header className="preview-toolbar">
      <h1>{app.name}</h1>
      <PreviewStatus updating={preview.updating} />
      <Button variant="secondary" onPress={() => void returnToJenzi()}>
        <RemixIcon name="arrow-left-line" size={16} /> Return to Jenzi
      </Button>
    </header>
    <PreviewError error={closeError || preview.error} />
    {preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
    {(app.platform === 'expo' || app.platform === 'linked') &&
      <PhonePreview startPhone={host.startPhone} key={app.id} id={app.id} standalone={app.platform === 'expo'} needsExpoSdk={preview.needsExpoSdk} />}
    {app.platform !== 'expo' && <PreviewFrame host={host} {...preview} platform={app.platform} empty="Build an app in Jenzi to see a preview." />}
  </main>;
}

export function LivePreviewEntry({ id, host }: { id: string; host: PreviewHost }) {
  const [app, setApp] = useState<PreviewApp>();
  const [error, setError] = useState(host.isAppId(id) ? '' : 'Invalid app ID.');
  useEffect(() => {
    if (!host.isAppId(id)) return;
    const controller = new AbortController();
    void host.listApps(controller.signal).then((apps) => {
      const match = apps.find((app) => app.id === id);
      if (match) setApp(match);
      else setError('App not found.');
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [host, id]);
  return app ? <LivePreviewWindow app={app} host={host} /> : <main className="live-preview-window">
    {error ? <PreviewError error={error} /> : <p role="status" className="preview-error">Loading app…</p>}
  </main>;
}
