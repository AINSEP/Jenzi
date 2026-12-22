import { AppAdminPage as BackendAdminPage } from '@jenzi/app-backend/react';
import { AppName } from '../../features/workspace';
import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { invoke } from '../../shared/api';
import { hasReactWeb, type AppSummary } from '../../shared/contracts';
import { appAdminPath, appAdminSections, type AppAdminSection } from '../../shared/shell-pages';
import { adminSectionCopy } from './app-admin-sections';

export function AppAdminPage({ app, section = appAdminSections[0], local, entry, navigate, renameApp }: {
  app: AppSummary; section?: AppAdminSection; local: boolean; entry?: string; navigate: (url: string) => void;
  renameApp: (id: string, name: string) => Promise<void>;
}) {
  if (!hasReactWeb(app)) return <BeingBuiltPage copy={adminSectionCopy[section]} scope={app.name}
    note="Local app data and sign-in are available for React web apps." />;
  const id = app.id;
  return <BackendAdminPage app={app} section={section} sectionTitle={adminSectionCopy[section].title}
    settings={<div className="dash-panel">
      <div className="dash-panel-head"><h2 className="dash-panel-title">App name</h2></div>
      <div className="dash-panel-body"><AppName app={app} renameApp={renameApp} as="div" /></div>
    </div>}
    local={local} entry={entry}
    records={{ href: record => appAdminPath(id, 'content', true, record), navigate }} Header={PageHeader}
    controls={{ status: signal => invoke('workspace.backend_status', { id }, signal),
      enable: () => invoke('workspace.backend_enable', { id }), stop: () => invoke('workspace.backend_stop', { id }),
      open: async signal => (await invoke('workspace.backend_admin', { id, section }, signal)).href }}
    request={(path, init) => fetch(`/api/app-backend/${encodeURIComponent(id)}/admin${path}`,
      { ...init, credentials: 'same-origin', cache: 'no-store' })} />;
}
