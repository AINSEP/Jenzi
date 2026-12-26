import { lazy, Suspense } from 'react';
import { AppAdminPage as BackendAdminPage } from '@jenzi/app-backend/react';
import { AppAgentPluginSwitches } from '@jenzi/agent-plugins/react';
import { AppName } from '../../features/workspace';
import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { useT } from '@jini-ai/ui';
import { subscribePluginRefresh } from '../../app/hooks';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { invoke } from '../../shared/api';
import { hasReactWeb, type AppSummary } from '../../shared/contracts';
import { appAdminPath, appAdminSections, type AppAdminSection } from '../../shared/shell-pages';
import { adminSectionCopy } from './app-admin-sections';

const AppMediaPage = lazy(() => import('./app-media').then(({ AppMediaPage }) => ({ default: AppMediaPage })));

const appAgentPlugins = {
  subscribe: subscribePluginRefresh,
  list: (appId: string, signal: AbortSignal) => invoke('agent_plugins.list', { appId }, signal),
  setEnabled: (appId: string, id: string, enabled: boolean) =>
    invoke(enabled ? 'agent_plugins.enable' : 'agent_plugins.disable', { appId, id }),
};

export function AppAdminPage({ app, section = appAdminSections[0], local, entry, navigate, renameApp }: {
  app: AppSummary; section?: AppAdminSection; local: boolean; entry?: string; navigate: (url: string) => void;
  renameApp: (id: string, name: string) => Promise<void>;
}) {
  const t = useT();
  const pluginSwitches = <AppAgentPluginSwitches key={app.id} appId={app.id} port={appAgentPlugins} />;
  if (section === 'media') return <Suspense fallback={<p role="status">{t('Loading media…')}</p>}>
    <AppMediaPage key={app.id} appId={app.id} />
  </Suspense>;
  if (!hasReactWeb(app)) {
    if (section === 'settings') return <section className="jini-page">
      <PageHeader title={t('App settings')} description={app.name} />{pluginSwitches}
    </section>;
    return <BeingBuiltPage copy={adminSectionCopy[section]} scope={app.name}
      note="Local app data and sign-in are available for React web apps." />;
  }
  const id = app.id;
  return <BackendAdminPage app={app} section={section} sectionTitle={adminSectionCopy[section].title}
    settings={<><div className="dash-panel">
      <div className="dash-panel-head"><h2 className="dash-panel-title">App name</h2></div>
      <div className="dash-panel-body"><AppName app={app} renameApp={renameApp} as="div" /></div>
    </div>{pluginSwitches}</>}
    local={local} entry={entry}
    records={{ href: record => appAdminPath(id, 'content', true, record), navigate }} Header={PageHeader}
    controls={{ status: signal => invoke('workspace.backend_status', { id }, signal),
      enable: () => invoke('workspace.backend_enable', { id }), stop: () => invoke('workspace.backend_stop', { id }),
      open: async signal => (await invoke('workspace.backend_admin', { id, section }, signal)).href }}
    request={(path, init) => fetch(`/api/app-backend/${encodeURIComponent(id)}/admin${path}`,
      { ...init, credentials: 'same-origin', cache: 'no-store' })} />;
}
