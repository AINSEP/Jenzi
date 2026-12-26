import type { ComponentProps } from 'react';
import { Workspace } from '../../features/workspace';
import { useWorkspace } from '../../features/workspace/hooks';
import type { WorkspaceTestPort } from '../../features/workspace/ports';
import { PaneEmpty, usePreviewChanges, useWorkspacePreview } from '@jenzi/preview/react';
import { previewHost } from './preview';
import { PublishedLinks, SourceDownloads } from './shipping';
import { useLocalAppServer } from './local-server.hooks';
import { appTestWarning, hasReactWeb, summaryFaces } from '../../shared/contracts';
import { invoke, shellWindowId } from '../../shared/api';

const tests: WorkspaceTestPort = {
  warning: appTestWarning,
  request: input => invoke('workspace.run_tests', { ...input, windowId: shellWindowId() }),
};

/** The running handler's address for the status bar. Its Stop button is in the header menu. */
function LocalAppServer({ panel, error }: ReturnType<typeof useLocalAppServer>) {
  if (!panel) return error ? <span role="alert">{error}</span> : null;
  return <section className="workspace-publication" aria-label="Local app server">
    <strong>Local app server</strong>
    <span>{panel.entry}</span>
    <code>{panel.url ?? 'Starting…'}</code>
  </section>;
}

type WorkspaceProps = Omit<ComponentProps<typeof Workspace>, 'publication' | 'useWorkspaceHook' | 'usePreview' | 'EmptyPane'> &
  Pick<Parameters<typeof useWorkspace>[0], 'route' | 'replaceRoute' | 'initialWorkspace'> & {
    refreshApps: () => void;
    previewWindow: Parameters<typeof useWorkspacePreview>[0]['previewWindow'];
    onRepair: Parameters<typeof useWorkspacePreview>[0]['onRepair'];
  };

export function WorkspaceWithPreview({ refreshApps, previewWindow, route, replaceRoute, initialWorkspace, onRepair, ...props }: WorkspaceProps) {
  const { app } = props;
  // The same connection invalidates Workspace source and owns the Preview lease.
  const connection = usePreviewChanges(app.id, previewHost);
  // The shell remounts this component for each app, so the server panel never carries over to another app.
  const server = useLocalAppServer(app.id);
  const web = hasReactWeb(app);
  const full = web ? summaryFaces(app).mobile : app.platform === 'linked' && !app.facesError;
  return <Workspace {...props} EmptyPane={PaneEmpty}
    publication={{
      actions: server.panel ? [{ id: 'stop-server', label: 'Stop server', onPress: server.panel.stop }] : [],
      status: <><LocalAppServer {...server} />{web && <PublishedLinks key={app.id} id={app.id} />}</>,
      downloads: web || full ? <SourceDownloads key={app.id} id={app.id} web={web} full={full} /> : undefined,
    }}
    useWorkspaceHook={() => useWorkspace({ id: app.id, invoke, tests, route, replaceRoute, initialWorkspace, previewRevision: connection.revision, sourceChange: connection.sourceChange })}
    usePreview={input => useWorkspacePreview({ ...input,
      app: { ...app, platform: input.platform, faces: input.faceControls.faces ?? app.faces },
      connection, previewWindow, host: previewHost, onRepair, refreshApps })} />;
}
