import type { ComponentProps } from 'react';
import { Workspace } from '../../features/workspace';
import { useWorkspace } from '../../features/workspace/hooks';
import { PaneEmpty, usePreviewChanges, useWorkspacePreview } from '@jenzi/preview/react';
import { previewHost } from './preview';
import { invoke } from '../../shared/api';

type WorkspaceProps = Omit<ComponentProps<typeof Workspace>, 'useWorkspaceHook' | 'usePreview' | 'EmptyPane'> &
  Pick<Parameters<typeof useWorkspace>[0], 'route' | 'replaceRoute' | 'initialWorkspace'> & {
    refreshApps: () => void;
    previewWindow: Parameters<typeof useWorkspacePreview>[0]['previewWindow'];
    onRepair: Parameters<typeof useWorkspacePreview>[0]['onRepair'];
  };

export function WorkspaceWithPreview({ refreshApps, previewWindow, route, replaceRoute, initialWorkspace, onRepair, ...props }: WorkspaceProps) {
  const { app } = props;
  // The same connection invalidates Workspace source and owns the Preview lease.
  const connection = usePreviewChanges(app.id, previewHost);
  return <Workspace {...props} EmptyPane={PaneEmpty}
    useWorkspaceHook={() => useWorkspace({ id: app.id, invoke, route, replaceRoute, initialWorkspace, previewRevision: connection.revision })}
    usePreview={input => useWorkspacePreview({ ...input,
      app: { ...app, platform: input.platform, faces: input.faceControls.faces ?? app.faces },
      connection, previewWindow, host: previewHost, onRepair, refreshApps })} />;
}
