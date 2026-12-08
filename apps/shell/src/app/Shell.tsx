import { lazy, Suspense } from 'react';
import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { AdminShell, type AdminShellLabels, type AdminShellPanel, type AdminShellRenderArgs, type AdminShellSidebarArgs } from '@jini-ai/admin/react/shell';
import { ChatFab } from '@jini-ai/admin/shell/components/ChatFab/ChatFab';
import { KitErrorBoundary, RemixIcon, useT } from '@jini-ai/ui';
import { IconButton } from '@jini-ai/ui-kit/react';
import { AppRows, AppsPage } from '../features/apps';
import { AssistantDock } from '../features/chat';
import { DockKit } from '../features/chat/kit';
import { Workspace, usePreviewWindow, useWorkspace } from '../features/workspace';
import { Settings } from '../features/settings';
import { Secrets } from '../features/secrets';
import { Trash } from '../features/trash';
import { Appearance } from '../features/appearance';
import { ShippingPage } from '../features/shipping';
import { AppAdminPage } from '../features/app-admin';
import { PluginsPanel } from '../composition/slices/plugins';
import { AgentPluginsPage } from '../composition/slices/agent-plugins';
import { AppUnavailable, SidebarTabs, routeAppId, useAppNav, type AppNav } from '../features/app-nav';
import { SidebarLinks, filterNav, useSidebarLinks } from '../features/sidebar-links';
import { useColorMode, useColorModeToggle } from '../features/appearance/hooks';
import { useInterfaceSettings } from '../features/settings/hooks';
import { panelNavigation, stepPageHistory, useHistoryNav } from './history.hooks';
import { PageHeader } from '../shared/PageHeader';
import { appAdminSection } from '../shared/shell-pages';
import { invoke } from '../shared/api';
import { navigation, themeEnvironment, useLocalSession, useShell, useShellDock, useShellTheme, useSkipLinkFocus, useTranslatedNav, subscribePluginRefresh } from './hooks';

const shellLabels: AdminShellLabels = {
  navigation: 'Jenzi navigation', openNavigation: 'Open navigation', closeNavigation: 'Close navigation',
  skipToContent: 'Skip to content', loading: 'Loading Jenzi…', sessionError: 'Jenzi could not open',
  retry: 'Retry', expandSidebar: 'Expand sidebar', collapseSidebar: 'Collapse sidebar', soon: 'Coming soon',
};
const Design = lazy(() => import('../features/design'));
const Observability = lazy(() => import('../features/observability'));
const Skills = lazy(() => import('../composition/slices/skills').then(({ SkillsPage }) => ({ default: SkillsPage })));
const Integrations = lazy(() => import('../composition/slices/integrations').then(({ IntegrationsPage }) => ({ default: IntegrationsPage })));
const openRoute = (routePath: string) => navigation.navigate({ base: '', routePath });
const replaceRoute = (routePath: string) => navigation.navigate({ base: '', routePath }, { replace: true });
const administration = 'Administration';
const addOns = 'Add-ons';
/** The assistant's one icon: the top bar toggle, the sidebar row and the Dashboard action. */
const assistantIcon = 'sparkling-2-line';
const workspaceScope = { id: 'local' };
const navIcons: Readonly<Record<string, string>> = {
  design: 'palette-line', apps: 'apps-2-line', workspace: 'code-box-line',
  dashboard: 'dashboard-line', 'agent-chat': assistantIcon, settings: 'settings-3-line', appearance: 'brush-3-line', secrets: 'key-2-line', trash: 'delete-bin-line',
  observability: 'pulse-line', plugins: 'plug-line', 'agent-plugins': 'box-3-line', skills: 'file-list-3-line', integrations: 'links-line',
};
function PageBar({ chatOpen, toggleChat }: { chatOpen: boolean; toggleChat: () => void }) {
  const t = useT();
  const history = useHistoryNav();
  const colorMode = useColorModeToggle();
  const modeLabel = t(colorMode.label);
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Meta' : 'Control';
  return <div className="jenzi-page-bar">
    <div className="jenzi-page-history" role="group" aria-label={t('Page history')}>
      {(['back', 'forward'] as const).map((direction) => {
        const back = direction === 'back';
        return <button key={direction} className="jenzi-page-button" type="button" disabled={!history[direction]}
          aria-label={t(back ? 'Go back' : 'Go forward')} title={t(back ? 'Go back' : 'Go forward')}
          aria-keyshortcuts={shortcut + '+' + (back ? '[' : ']')} onClick={() => stepPageHistory(direction)}>
          <RemixIcon name={back ? 'arrow-left-s-line' : 'arrow-right-s-line'} size={18} />
        </button>;
      })}
    </div>
    <div className="jenzi-page-actions" role="group" aria-label={t('App controls')}>
      <IconButton label={t('Toggle assistant')} variant="ghost" attrs={{ 'aria-pressed': chatOpen }} className="jenzi-page-button"
        onPress={toggleChat}><RemixIcon name={assistantIcon} size={16} /></IconButton>
      <IconButton label={modeLabel} variant="ghost" ref={button => { if (button) button.title = modeLabel; }} className="jenzi-page-button"
        onPress={colorMode.toggle}><RemixIcon name={colorMode.icon} size={16} /></IconButton>
      {(['Secrets', 'Settings'] as const).map(label => <IconButton key={label} label={t(label)} variant="ghost"
        className="jenzi-page-button" onPress={() => openRoute('/' + label.toLowerCase())}>
        <RemixIcon name={navIcons[label.toLowerCase()]} size={16} />
      </IconButton>)}
    </div>
  </div>;
}

/**
 * Use the shared sidebar's active and rail behavior with Jini's RemixIcon renderer. "Soon" rows get
 * the same CSS pill as the App admin rows, so it stays out of the row's accessible name.
 */
function SidebarItems({ groups, openChat }: Pick<SidebarNavProps, 'groups'> & { openChat: () => void }) {
  const t = useT();
  const { railTooltipProps } = useSidebar();
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item, { active, href }) =>
    item.id === 'agent-chat' ? <button type="button" className="cms-item cms-chat-action"
      onClick={openChat} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id]} size={16} /><span>{item.label}</span>
    </button> : <a className={active ? 'cms-item active' : 'cms-item'} href={href}
      aria-current={active ? 'page' : undefined} data-soon={item.soon ? t('Soon') : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id] ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  return <Sidebar.Nav groups={groups} renderItem={renderItem} />;
}

/** Compose Jini's sidebar slots in the order used by Tovu's admin shell. */
function ShellSidebar({ sidebarProps, setDrawerOpen, nav, openChat, appNav, colorMode }: AdminShellSidebarArgs & {
  openChat: () => void; appNav: AppNav; colorMode: ReturnType<typeof useColorMode>;
}) {
  const t = useT();
  const links = useSidebarLinks();
  return <Sidebar {...sidebarProps}>
    <Sidebar.MobileHeader title={t("Navigation")} onClose={() => setDrawerOpen(false)} />
    <a className="sidebar-brand" href="/">
      <picture>
        {colorMode === 'system' && <source media="(prefers-color-scheme: light)" srcSet="/brand/jenzi-mark-white-64.png" />}
        <img className="brand-mark" alt="" src={colorMode === 'light' ? '/brand/jenzi-mark-white-64.png' : '/brand/jenzi-mark-black-64.png'} />
      </picture>
      <span>Jenzi</span>
    </a>
    <SidebarTabs nav={appNav}
      jenzi={<SidebarItems groups={filterNav(nav, links.hidden)} openChat={() => { setDrawerOpen(false); openChat(); }} />} />
    <Sidebar.Footer className="jenzi-sidebar-foot">
      <SidebarLinks groups={nav} links={links} navId={sidebarProps.id} />
      <Sidebar.RailToggle expandLabel={t(shellLabels.expandSidebar)} collapseLabel={t(shellLabels.collapseSidebar)} />
    </Sidebar.Footer>
  </Sidebar>;
}

function Dashboard({ apps, openChat }: { apps: ReturnType<typeof useShell>['apps']; openChat: () => void }) {
  const t = useT();
  return <section className="jini-page overview-page">
    <PageHeader title={t("Dashboard")} description="Build and preview React and Expo apps in your local workspace." />
    <div className="dashboard-actions">
      <a className="dash-panel dashboard-action" href="/apps">
        <span className="app-icon primary-icon"><RemixIcon name="code-s-slash-line" size={20} /></span>
        <span><strong>Vibe coding</strong><small>Create or reopen an app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </a>
      <button type="button" className="dash-panel dashboard-action dashboard-chat-action" onClick={openChat}>
        <span className="app-icon"><RemixIcon name={assistantIcon} size={19} /></span>
        <span><strong>Agent chat</strong><small>Ask a question or plan your next app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </button>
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

function RoutedPanel({ panel, args }: { panel: AdminShellPanel; args: AdminShellRenderArgs }) {
  return panel.render(args);
}

function recoverPanel(panel: AdminShellPanel): AdminShellPanel {
  return { ...panel, render: args => <KitErrorBoundary key={panel.id}
    title="This Jenzi page could not open. Try again, or use the navigation to open another page."
    incident={{ step: 'Open Jenzi page', operation: 'jenzi.ui.page' }}>
    <RoutedPanel panel={panel} args={args} />
  </KitErrorBoundary> };
}

export function Shell({ useShellHook = useShell }: { useShellHook?: typeof useShell } = {}) {
  const { apps, activeApp, pathname, route } = useShellHook();
  const query = new URLSearchParams(route.split('?')[1]);
  const workspaceApp = ['/workspace', '/design'].includes(pathname) ||
    ((pathname === '/app-admin' || pathname === '/ship') && query.get('app') === activeApp?.id) ? activeApp : undefined;
  const previewWindow = usePreviewWindow();
  const { dockApp, chatOpen, openChat, closeChat, expanded, toggleExpanded, workspaceReply, dockRef, fabRef, onReply, onSettled, openDesignDraft } =
    useShellDock(pathname, workspaceApp, apps.refresh);
  const colorMode = useColorMode();
  useSkipLinkFocus();
  const interfaceSettings = useInterfaceSettings();
  const t = useT();
  const labels = Object.fromEntries(Object.entries(shellLabels).map(([key, label]) => [key, t(label)])) as unknown as AdminShellLabels;
  const translateNav = useTranslatedNav();
  const dashboard = () => <Dashboard apps={apps} openChat={openChat} />;
  const appNav = useAppNav({ apps: apps.apps, loading: apps.loading, activeApp, pathname, route, navigate: openRoute });
  // A deep link to an unknown or trashed app never falls back to another app.
  const unavailable = appNav.status === 'unavailable';
  const panels: AdminShellPanel[] = [
    { id: 'apps', description: 'List apps', nav: { label: 'Apps', order: 2 },
      render: () => <AppsPage useAppsHook={() => apps} /> },
    { id: 'workspace', description: 'Build apps', render: () => unavailable ? <AppUnavailable title="Workspace" /> : activeApp
      ? <Workspace key={activeApp.id} app={activeApp} previewWindow={previewWindow} renameApp={apps.rename}
          useWorkspaceHook={() => useWorkspace({ id: activeApp.id, invoke, route, replaceRoute,
            initialWorkspace: workspaceReply?.id === activeApp.id ? workspaceReply.reply?.workspace : undefined })}
          agentUpdate={workspaceReply?.id === activeApp.id ? workspaceReply : undefined}
        />
      : <section className="jini-page overview-page"><PageHeader title="Workspace" />
          <div className="dash-panel empty-state">
            <p role={apps.loading ? 'status' : undefined}>{apps.loading ? 'Loading…' : 'Choose an app to open its workspace.'}</p>
            {!apps.loading && <a className="text-link" href="/apps">Go to Apps <RemixIcon name="arrow-right-line" size={16} /></a>}
          </div>
        </section> },
    { id: 'design', description: 'Design app screens',
      render: () => unavailable ? <AppUnavailable title="Design" /> : <Suspense fallback={<p role="status">Opening Design…</p>}><Design
        apps={apps.apps} id={activeApp?.id} route={route} boardId={query.get('board') ?? undefined}
        screenId={query.get('screen') ?? undefined} navigate={openRoute} replaceRoute={replaceRoute} openDraft={openDesignDraft} /></Suspense> },
    { id: 'plugins', description: 'Manage local plugins and open their views',
      nav: { label: 'Plugins', group: addOns, order: 40 },
      render: () => <PluginsPanel focusedId={query.get('plugin') ?? undefined} onRefresh={subscribePluginRefresh} /> },
    { id: 'agent-plugins', description: 'Manage Agent plugins and inspect skill packages',
      nav: { label: 'Agent plugins', group: addOns, order: 41 },
      render: () => <AgentPluginsPage onRefresh={subscribePluginRefresh} /> },
    { id: 'skills', description: 'Manage the skills available to your agents',
      nav: { label: 'Skills', group: addOns, order: 42 },
      render: () => <Suspense fallback={<p role="status">{t('Loading…')}</p>}><Skills /></Suspense> },
    { id: 'integrations', description: 'Manage remote MCP servers and their tool access',
      nav: { label: 'Integrations', group: addOns, order: 43, soon: true, soonPreviewable: true },
      render: () => <Suspense fallback={<p role="status">{t('Loading…')}</p>}><Integrations /></Suspense> },
    { id: 'settings', description: 'Manage Jenzi preferences', nav: { label: 'Settings', group: administration, order: 10 },
      render: () => <Settings interfaceSettings={interfaceSettings} tab={query.get('tab')} replaceRoute={replaceRoute} /> },
    { id: 'appearance', description: 'Change how Jenzi looks', nav: { label: 'Appearance', group: administration, order: 15 },
      render: () => <Appearance /> },
    { id: 'secrets', description: 'Manage app and project credentials', nav: { label: 'Secrets', group: administration, order: 20 },
      render: () => unavailable ? <AppUnavailable title="Secrets" />
        : <Secrets appId={appNav.status === 'ready' ? routeAppId(pathname, query) : undefined} /> },
    { id: 'ship', description: 'Ship the saved React app',
      render: () => appNav.app?.platform === 'react' ? <ShippingPage id={appNav.app.id} appName={appNav.app.name} />
        : appNav.status === 'loading' ? <p role="status">{t('Loading…')}</p> : <AppUnavailable title="Ship" /> },
    { id: 'app-admin', description: 'The app’s own local Admin',
      render: () => appNav.app ? <AppAdminPage app={appNav.app} section={appAdminSection(query.get('section'))}
        local={query.get('local') === '1'} entry={query.get('entry') ?? undefined} navigate={openRoute} />
        : appNav.status === 'loading' ? <p role="status">{t('Loading…')}</p> : <AppUnavailable title="App admin" /> },
    { id: 'observability', description: 'Read local incidents and tool gaps',
      nav: { label: 'Observability', group: administration, order: 25 },
      render: () => <Suspense fallback={<p role="status">Opening Observability…</p>}>
        <Observability tabId={query.get('tab')} />
      </Suspense> },
    { id: 'trash', description: 'Restore or permanently delete removed work', nav: { label: 'Trash', group: administration, order: 30 },
      render: () => <Trash /> },
    { id: 'templates', description: 'Templates',
      render: () => <section className="jini-page"><PageHeader title="Templates" /></section> },
    { id: 'dashboard', description: 'Dashboard', nav: { label: 'Dashboard', order: 0 }, render: dashboard },
    { id: 'agent-chat', description: 'Chat with the Jenzi agent', nav: { label: 'Agent chat', order: 1 },
      render: dashboard },
  ];
  return <AdminShell title="Jenzi" apiBase="/api" workspace={workspaceScope} adminBase=""
    defaultPanelId="dashboard" railStorageKey="jenzi-shell-sidebar" navigation={panelNavigation} panels={panels.map(recoverPanel)} labels={labels} translateNav={translateNav} colorScheme={colorMode}
    useHostSession={useLocalSession} useThemeHook={useShellTheme}
    themeEnvironment={themeEnvironment}
    slots={{ login: () => null, sidebar: (args) => <ShellSidebar {...args} openChat={openChat} appNav={appNav} colorMode={colorMode} />,
      topbar: <PageBar chatOpen={chatOpen} toggleChat={chatOpen ? closeChat : openChat} />,
      assistantAside: <DockKit>
        <aside ref={dockRef} className={`admin-chat-dock${expanded ? ' is-expanded' : ''}`}
          hidden={!chatOpen} inert={!chatOpen} tabIndex={-1} aria-label="Assistant" data-jini-tip-bounds="">
          <AssistantDock key={dockApp?.id ?? 'agent'} app={dockApp} open={chatOpen} close={closeChat}
            expand={toggleExpanded} expanded={expanded} onReply={onReply} onSettled={onSettled} />
        </aside>
        {(!chatOpen || !interfaceSettings.hideChatFabWhileOpen) && <ChatFab ref={fabRef} open={chatOpen} onToggle={chatOpen ? closeChat : openChat} positionStorageKey="jenzi-chat-fab" avoidBottomPx={0} avoidRightPx={0} />}
      </DockKit> }}
  />;
}
