import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { buildSrcDoc } from '@jini-ai/ui/renderers';
import { Button } from '@jini-ai/ui-kit/react';
import { invoke } from '../../shared/api';
import { appIdPattern, type AppSummary } from '../../shared/contracts';
import { workspacePath } from '../../shared/paths';
import { useLivePreview, usePreviewChanges } from './preview.hooks';

type Model = ReturnType<typeof useLivePreview>;

export function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><div>{children}</div></div>;
}

export function PreviewFrame({ artifact, updating, empty }: Pick<Model, 'artifact' | 'updating'> & { empty: string }) {
  const html = artifact && 'html' in artifact ? artifact.html : null;
  const srcDoc = useMemo(() => html ? buildSrcDoc({ html }, {
    csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
  }) : null, [html]);
  return <div className="preview-render">
    {artifact && 'expoUrl' in artifact ? <div className="expo-preview">
      <div className="expo-phone"><iframe key={artifact.key} title="React Native / Expo preview"
        src={artifact.expoUrl} sandbox="allow-scripts" referrerPolicy="no-referrer" /></div>
    </div> : artifact && srcDoc ? <iframe key={artifact.key} title="React app preview" srcDoc={srcDoc}
      sandbox="allow-scripts" referrerPolicy="no-referrer" />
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
