import { PhonePreview } from './phone-preview';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { buildSrcDoc } from '@jini-ai/ui/renderers';
import { Button } from '@jini-ai/ui-kit/react';
import { invoke } from '../../shared/api';
import { appIdPattern, type AppSummary } from '../../shared/contracts';
import { workspacePath } from '../../shared/paths';
import { bindPreviewStorage } from '../../shared/preview-storage';
import { useLivePreview, usePreviewChanges, usePreviewErrors } from './preview.hooks';
import { ExpoDownloadApproval } from './expo-approval';

export { ExpoDownloadApproval };

type Model = ReturnType<typeof useLivePreview>;

export function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><div>{children}</div></div>;
}

export function PreviewFrame({ artifact, updating, reportScope, empty }: Pick<Model, 'artifact' | 'updating' | 'reportScope'> & { empty: string }) {
  const errorFrame = usePreviewErrors(reportScope);
  const phoneFrame = useRef<HTMLIFrameElement>(null);
  const [storageFailure, setStorageFailure] = useState<string>();
  useLayoutEffect(() => {
    if (!artifact?.key) return;
    return bindPreviewStorage(reportScope.id, () => [errorFrame.current, phoneFrame.current], () => setStorageFailure(artifact.key));
  }, [reportScope.id, artifact?.key, errorFrame]);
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
      <div className="linked-preview-panes">
        <section aria-label="React web preview" className="linked-pane linked-web">
          <div className="linked-pane-label">React web preview</div>
          <iframe ref={errorFrame} key={artifact.key + '-web'} title="React web preview" src={artifact.webUrl} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer"/>
        </section>
        <section aria-label="Expo web preview" className="linked-pane linked-phone">
          <div className="linked-pane-label">Expo web preview</div>
          <iframe ref={phoneFrame} key={artifact.key + '-phone'} title="Expo web preview" src={artifact.expoUrl} sandbox="allow-scripts" referrerPolicy="no-referrer"/>
        </section>
      </div>
    </div>;
  }
  return <div className="preview-render">
    {storageStatus}
    {artifact && 'expoUrl' in artifact ? <div className="expo-preview">
      <div className="expo-preview-label">Expo web preview</div>
      <div className="expo-phone"><iframe ref={phoneFrame} key={artifact.key} title="Expo web preview"
        src={artifact.expoUrl} sandbox="allow-scripts" referrerPolicy="no-referrer" /></div>
    </div> : artifact && srcDoc ? <iframe ref={errorFrame} key={artifact.key} title="React app preview" srcDoc={srcDoc}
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

function LivePreviewWindow({ app }: { app: AppSummary }) {
  const preview = useLivePreview(app.id, usePreviewChanges(app.id));
  const [closeError, setCloseError] = useState('');
  useEffect(() => { document.title = `${app.name} — Preview`; }, [app.name]);

  async function returnToJenzi() {
    try {
      if (window.jenziPreview) await window.jenziPreview.returnToJenzi();
      else if (window.opener) {
        window.opener.focus();
        window.close();
      } else window.location.replace(workspacePath(app.id));
    } catch (failure) { setCloseError((failure as Error).message); }
  }
  return <main className={`live-preview-window${app.platform === 'expo' ? ' live-preview-expo' : ''}`}>
    <header className="preview-toolbar">
      <h1>{app.name}</h1>
      <PreviewStatus updating={preview.updating} />
      <Button variant="secondary" onPress={() => void returnToJenzi()}>
        <RemixIcon name="arrow-left-line" size={16} /> Return to Jenzi
      </Button>
    </header>
    <PreviewError error={closeError || preview.error} />
    {preview.needsExpoSdk && <ExpoDownloadApproval key={app.id} id={app.id} />}
    {(app.platform === 'expo' || app.platform === 'linked') &&
      <PhonePreview key={app.id} id={app.id} needsExpoSdk={preview.needsExpoSdk} />}
    <PreviewFrame {...preview} empty="Build an app in Jenzi to see a preview." />
  </main>;
}

export function LivePreviewEntry({ id }: { id: string }) {
  const [app, setApp] = useState<AppSummary>();
  const [error, setError] = useState(appIdPattern.test(id) ? '' : 'Invalid app ID.');
  useEffect(() => {
    if (!appIdPattern.test(id)) return;
    const controller = new AbortController();
    void invoke('apps.list', {}, controller.signal).then((apps) => {
      const match = apps.find((app) => app.id === id);
      if (match) setApp(match);
      else setError('App not found.');
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [id]);
  return app ? <LivePreviewWindow app={app} /> : <main className="live-preview-window">
    {error ? <PreviewError error={error} /> : <p role="status" className="preview-error">Loading app…</p>}
  </main>;
}
