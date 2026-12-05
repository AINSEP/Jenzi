import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { AdminShell, type AdminShellLabels, type AdminShellPanel, type AdminShellSidebarArgs } from '@jini-ai/admin/react/shell';
import { RemixIcon } from '@jini-ai/ui';
import { defaultAdminTheme } from '@jini-ai/ui/theme';
import { IconButton } from '@jini-ai/ui-kit/react';
import { AppRows, AppsPage } from '../features/apps';
import { AgentChat, useAgentChat } from '../features/chat';
import { ExpoPreviewPage, Workspace, useWorkspace } from '../features/workspace';
import { PageHeader } from '../shared/PageHeader';
import { invoke } from '../shared/api';
import { navigation, themeEnvironment, themePreferenceStore, useLocalSession, useShell, useShellTheme } from './hooks';

const labels: AdminShellLabels = {
  navigation: 'Jenzi navigation', openNavigation: 'Open navigation', closeNavigation: 'Close navigation',
  skipToContent: 'Skip to content', loading: 'Loading Jenzi…', sessionError: 'Jenzi could not open',
  retry: 'Retry', expandSidebar: 'Expand sidebar', collapseSidebar: 'Collapse sidebar', soon: 'Coming soon',
};
const vibeGroup = 'Vibe coding';
const workspaceScope = { id: 'local' };
const navIcons: Readonly<Record<string, string>> = {
  apps: 'apps-2-line', workspace: 'code-box-line', templates: 'layout-grid-line',
  expo: 'smartphone-line', dashboard: 'dashboard-line', 'agent-chat': 'chat-3-line',
};

/** Use the shared sidebar's active and rail behavior with Jini's RemixIcon renderer. */
function SidebarItems({ groups }: Pick<SidebarNavProps, 'groups'>) {
  const { railTooltipProps } = useSidebar();
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item, { active, href }) =>
    <a className={active ? 'cms-item active' : 'cms-item'} href={href}
      aria-current={active ? 'page' : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id] ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  return <Sidebar.Nav groups={groups} collapsibleGroups={[vibeGroup]} renderItem={renderItem} />;
}

/** Compose Jini's sidebar slots in the order used by Tovu's admin shell. */
function ShellSidebar({ sidebarProps, setDrawerOpen, nav, appearance }: AdminShellSidebarArgs) {
  const isDark = appearance?.resolved === 'dark';
  const themeLabel = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  return <Sidebar {...sidebarProps}>
    <Sidebar.MobileHeader title="Navigation" onClose={() => setDrawerOpen(false)} />
    <a className="sidebar-brand" href="/">
      <span className="brand-mark" aria-hidden="true"><RemixIcon name="code-s-slash-line" size={17} /></span>
      <span>Jenzi</span>
    </a>
    <SidebarItems groups={nav.slice(0, 1)} />
    <SidebarItems groups={nav.slice(1)} />
    <Sidebar.RailToggle expandLabel={labels.expandSidebar} collapseLabel={labels.collapseSidebar} />
    <Sidebar.Footer>
      {appearance && <IconButton label={themeLabel} variant="ghost" className="theme-button"
        onPress={() => appearance.setPreference({ preference: isDark ? 'light' : 'dark' })}>
        <RemixIcon name={isDark ? 'sun-line' : 'moon-line'} size={16} />
      </IconButton>}
    </Sidebar.Footer>
  </Sidebar>;
}

function Dashboard({ apps }: { apps: ReturnType<typeof useShell>['apps'] }) {
  return <section className="jini-page overview-page">
    <PageHeader title="Dashboard" description="Build and preview React and Expo apps in your local workspace." />
    <div className="dashboard-actions">
      <a className="dash-panel dashboard-action" href="/apps">
        <span className="app-icon primary-icon"><RemixIcon name="code-s-slash-line" size={20} /></span>
        <span><strong>Vibe coding</strong><small>Create or reopen an app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </a>
      <a className="dash-panel dashboard-action" href="/agent-chat">
        <span className="app-icon"><RemixIcon name="chat-3-line" size={19} /></span>
        <span><strong>Agent chat</strong><small>Ask a question or plan your next app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </a>
    </div>
    <section className="dash-panel">
      <header className="dash-panel-head">
        <h2 className="dash-panel-title">Recent apps</h2>
        <a className="text-link" href="/apps">View all apps <RemixIcon name="arrow-right-s-line" size={15} /></a>
      </header>
      {apps.loading ? <p role="status" className="dash-panel-body">Loading apps…</p>
        : apps.error ? <p role="alert" className="dash-panel-body page-error">{apps.error}</p>
        : apps.apps.length ? <AppRows apps={apps.apps.slice(0, 3)} />
        : <p className="dash-panel-body">Your projects will appear here once you create an app.</p>}
    </section>
  </section>;
}

export function Shell({ useShellHook = useShell }: { useShellHook?: typeof useShell } = {}) {
  const { apps, activeApp } = useShellHook();
  const expoApp = activeApp?.platform === 'expo' ? activeApp : apps.apps.find(({ platform }) => platform === 'expo');
  const panels: AdminShellPanel[] = [
    { id: 'apps', description: 'List apps', nav: { label: 'Apps', group: vibeGroup },
      render: () => <AppsPage useAppsHook={() => apps} /> },
    { id: 'workspace', description: 'Build apps', nav: { label: 'Workspace', group: vibeGroup }, render: () => activeApp
      ? <Workspace key={activeApp.id} id={activeApp.id} name={activeApp.name}
          useWorkspaceHook={() => useWorkspace({ id: activeApp.id, invoke })}
          chat={(onReply, onSettled) => <AgentChat workspace useChatHook={() => useAgentChat({ invoke, appId: activeApp.id, onReply, onSettled })} />}
        />
      : <section className="jini-page overview-page"><PageHeader title="Workspace" />
          <div className="dash-panel empty-state">
            <p role={apps.loading ? 'status' : undefined}>{apps.loading ? 'Loading…' : 'Choose an app to open its workspace.'}</p>
            {!apps.loading && <a className="text-link" href="/apps">Go to Apps <RemixIcon name="arrow-right-line" size={16} /></a>}
          </div>
        </section> },
    { id: 'templates', description: 'Templates', nav: { label: 'Templates', group: vibeGroup },
      render: () => <section className="jini-page"><PageHeader title="Templates" /></section> },
    { id: 'expo', description: 'React Native / Expo preview', nav: { label: 'React Native / Expo preview', group: vibeGroup },
      render: () => expoApp
        ? <ExpoPreviewPage key={expoApp.id} id={expoApp.id} name={expoApp.name} useWorkspaceHook={() => useWorkspace({ id: expoApp.id, invoke })} />
        : <section className="jini-page"><PageHeader title="React Native / Expo preview" />
            {apps.loading ? <p role="status">Loading apps…</p> : <a className="text-link" href="/apps">Create an Expo app in Apps</a>}
          </section> },
    { id: 'dashboard', description: 'Dashboard', nav: { label: 'Dashboard', group: 'Jenzi' }, render: () => <Dashboard apps={apps} /> },
    { id: 'agent-chat', description: 'Chat with the Jenzi agent', nav: { label: 'Agent chat', group: 'Jenzi' },
      render: () => <AgentChat key="agent-chat" useChatHook={() => useAgentChat({ invoke })} /> },
  ];
  return <AdminShell title="Jenzi" apiBase="/api" workspace={workspaceScope} adminBase=""
    defaultPanelId="dashboard" railStorageKey="jenzi-shell-sidebar" navigation={navigation} panels={panels} labels={labels}
    useHostSession={useLocalSession} useThemeHook={useShellTheme} theme={defaultAdminTheme}
    themeEnvironment={themeEnvironment} themePreferenceStore={themePreferenceStore}
    slots={{ login: () => null, sidebar: ShellSidebar }}
  />;
}
