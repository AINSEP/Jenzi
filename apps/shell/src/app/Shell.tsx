import { agentHandle } from '@jini-ai/core/agent-handles';
import { lazy, Suspense, type ReactNode } from 'react';
import { AdminShell, PageHeader, type AdminShellLabels, type AdminShellPanel, type AdminShellRenderArgs } from '@jini-ai/admin/react/shell';
import { ChatFab } from '@jini-ai/admin/shell/components/ChatFab/ChatFab';
import { KitErrorBoundary, RemixIcon, useT } from '@jini-ai/ui';
import { IconButton } from '@jini-ai/ui-kit/react';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import '@jini-ai/ui/load-failure.css';
import { AppRows } from '../composition/slices/apps';
import { AssistantDock } from '../composition/slices/chat';
import { WorkspaceWithPreview } from '../composition/slices/workspace';
import { ExpoPage, PhoneReportProvider, useShellPreviewWindow } from '../composition/slices/preview';
import { useInterfaceSettings } from '../composition/slices/settings';
import { Appearance, useColorMode, useColorModeToggle, usePillNavigation } from '../composition/slices/appearance';
import { mobileStoreFixture } from '../composition/app-nav/hooks';
import { PublishingDestinations } from '../composition/slices/shipping';
import { AppAdminPage } from '../composition/slices/app-backend';
import { Design } from '../composition/slices/design';
import Observability, { ObservabilityMemorySlot } from '../composition/slices/observability';
import { onTerminalAction, WorkspaceTerminal } from '../composition/slices/terminal';
import { buildAddOnPanels } from '../composition/add-ons';
import { AppUnavailable, routeAppId, useAppNav } from '../composition/app-nav';
import { ShellSidebar, assistantIcon, navIcons } from '../composition/sidebar';
import { panelNavigation, stepPageHistory, useHistoryNav } from './history.hooks';
import { usePageAppId } from './page-context';
import { appDisplayName, type AppSummary } from '../../composition/app-catalog';
import { appIdPattern, hasReactWeb } from '../shared/contracts';
import { appAdminSection, pageTitle } from '../shared/shell-pages';
import { navigation, themeEnvironment, useAppChatLinks, useAppPageNavigation, useLocalSession, usePhoneReport, useRepairSender, useShell, useChatPage, useShellDock, useShellTheme, useEscapeClosesSection, useChatLinkArrival, useSkipLinkFocus, useTranslatedNav, subscribePluginRefresh, useDocumentTitle, usePageScrollReset } from './hooks';

const AppMediaPage = lazy(() => import('../composition/slices/media').then(module => ({ default: module.AppMediaPage })));
const AppsPage = lazy(() => import('../composition/slices/apps-page'));
const SettingsPage = lazy(() => import('../composition/slices/settings-page'));
const Secrets = lazy(() => import('../composition/slices/secrets').then(module => ({ default: module.Secrets })));
const Trash = lazy(() => import('../composition/slices/trash').then(module => ({ default: module.Trash })));
const StorePublishingPage = lazy(() => import('../composition/slices/store-publishing').then(module => ({ default: module.StorePublishingPage })));

const shellLabels: AdminShellLabels = {
  navigation: 'Jenzi navigation', openNavigation: 'Open navigation', closeNavigation: 'Close navigation',
  skipToContent: 'Skip to content', loading: 'Loading Jenzi…', sessionError: 'Jenzi could not open',
  retry: 'Retry', expandSidebar: 'Expand sidebar', collapseSidebar: 'Collapse sidebar', soon: 'Coming soon',
};
const openRoute = (routePath: string) => navigation.navigate({ base: '', routePath });
const replaceRoute = (routePath: string) => navigation.navigate({ base: '', routePath }, { replace: true });
const administration = 'Administration';
const sidebarGroupIds = new Map<string | undefined, string>([
  [undefined, 'workshop'], ['Add-ons', 'add-ons'], [administration, 'administration'],
]);
const workspaceScope = { id: 'local' };
function PageBar({ chatOpen, toggleChat, memory }: { chatOpen: boolean; toggleChat: () => void; memory: ReactNode }) {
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
          {...agentHandle({ handle: 'history-' + direction }, { role: 'button', label: back ? 'Go back' : 'Go forward' })}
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
      <IconButton label={t('Secrets')} variant="ghost" className="jenzi-page-button" onPress={() => openRoute('/secrets')}>
        <RemixIcon name={navIcons.secrets} size={16} />
      </IconButton>
      {memory}
      <IconButton label={t('Settings')} variant="ghost" className="jenzi-page-button" onPress={() => openRoute('/settings')}>
        <RemixIcon name={navIcons.settings} size={16} />
      </IconButton>
    </div>
  </div>;
}

function Dashboard({ apps, openChat }: { apps: ReturnType<typeof useShell>['apps']; openChat: () => void }) {
  const t = useT();
  return <section className="jini-page overview-page">
    <PageHeader title={t("Dashboard")} description="Build and preview React and Expo apps in your local workspace." />
    <div className="dashboard-actions">
      <a className="dash-panel dashboard-action" href="/apps"
        {...agentHandle({ handle: 'dashboard-coding' }, { role: 'link', label: 'Vibe coding' })}>
        <span className="app-icon primary-icon"><RemixIcon name="code-s-slash-line" size={20} /></span>
        <span><strong>Vibe coding</strong><small>Create or reopen an app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </a>
      <button type="button" className="dash-panel dashboard-action dashboard-chat-action" onClick={openChat}
        {...agentHandle({ handle: 'dashboard-chat' }, { role: 'button', label: 'Agent chat' })}>
        <span className="app-icon"><RemixIcon name={assistantIcon} size={19} /></span>
        <span><strong>Agent chat</strong><small>Ask a question or plan your next app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </button>
    </div>
    <section className="dash-panel">
      <header className="dash-panel-head">
        <h2 className="dash-panel-title">Recent apps</h2>
        <a className="text-link" href="/apps" {...agentHandle({ handle: 'dashboard-all-apps' }, { role: 'link', label: 'View all apps' })}>View all apps <RemixIcon name="arrow-right-s-line" size={15} /></a>
      </header>
      {apps.loading ? <p role="status" className="dash-panel-body">Loading apps…</p>
        : apps.loadError ? <LoadFailureNotice className="dash-panel-body" message="Could not load your apps." detail={apps.loadError}
          onRetry={apps.refresh} retryLabel="Try again" retryingLabel="Trying again…" />
        : apps.apps.length ? <AppRows apps={apps.apps.slice(0, 3)} />
        : <p className="dash-panel-body">Your projects will appear here once you create an app.</p>}
    </section>
  </section>;
}

function RoutedPanel({ panel, args }: { panel: AdminShellPanel; args: AdminShellRenderArgs }) {
  return panel.render(args);
}

const lazyPanels = new Set(['apps', 'design', 'plugins', 'skills', 'connectors', 'integrations', 'observability', 'media',
  'settings', 'secrets', 'trash']);

function recoverPanel(panel: AdminShellPanel): AdminShellPanel {
  return { ...panel, render: args => <KitErrorBoundary key={panel.id} recoverLoad={lazyPanels.has(panel.id)} appName="Jenzi"
    title="This Jenzi page could not open. Try again, or use the navigation to open another page."
    incident={{ step: 'Open Jenzi page', operation: 'jenzi.ui.page' }}>
    <RoutedPanel panel={panel} args={args} />
  </KitErrorBoundary> };
}

function selectedAppLabel(app: AppSummary | undefined, apps: readonly AppSummary[]) {
  return app && appDisplayName(app, apps);
}

export function Shell({ useShellHook = useShell }: { useShellHook?: typeof useShell } = {}) {
  const { apps, activeApp, pathname, route, hasSelection } = useShellHook();
  const query = new URLSearchParams(route.split('?')[1]);
  const appRef = routeAppId(pathname, query);
  const routeApp = appRef && (appRef === activeApp?.id || appRef === activeApp?.slug) ? activeApp : undefined;
  const appPage = useAppPageNavigation(appRef, routeApp?.id);
  usePageAppId(route, routeApp?.id);
  const workspaceApp = ['/workspace', '/design'].includes(pathname) ||
    (['/app-admin', '/secrets', '/expo', '/media'].includes(pathname) && routeApp) ? activeApp : undefined;
  // Until the app list arrives the dock can only show the main chat. A message typed there would not follow.
  const findingApp = apps.loading && !activeApp && (['/workspace', '/design'].includes(pathname) || !!appRef);
  const previewWindow = useShellPreviewWindow();
  const { dockApp, chatOpen, openChat, closeChat, workspaceReply, dockRef, fabRef, onReply, onSettled } =
    useShellDock(pathname, workspaceApp, apps.refresh);
  const chatPage = useChatPage(pathname, route, openRoute, openChat);
  const appChats = useAppChatLinks(apps.apps, openRoute);
  const repairSender = useRepairSender();
  const { draftTarget, stageReport, draftInChat, openDesignDraft, draftFailure } = usePhoneReport(activeApp?.id, dockApp?.id, openChat);
  async function repairPreview(viewId: string, offer: string) {
    if (!activeApp || dockApp?.id !== activeApp.id || !repairSender.current) {
      throw new Error('Wait for this app’s assistant to open.');
    }
    const send = repairSender.current(viewId, offer);
    openChat();
    await send;
  }
  const colorMode = useColorMode();
  const pillNavigation = usePillNavigation();
  useSkipLinkFocus();
  useEscapeClosesSection();
  useChatLinkArrival();
  usePageScrollReset(pathname);
  const interfaceSettings = useInterfaceSettings();
  const t = useT();
  const labels = Object.fromEntries(Object.entries(shellLabels).map(([key, label]) => [key, t(label)])) as unknown as AdminShellLabels;
  const translateNav = useTranslatedNav(sidebarGroupIds);
  const dashboard = () => <Dashboard apps={apps} openChat={openChat} />;
  const appNav = useAppNav({ apps: apps.apps, loading: apps.loading, failed: !!apps.loadError, activeApp, pathname, route, hasSelection, navigate: openRoute });
  const activeAppLabel = selectedAppLabel(activeApp, apps.apps);
  // A deep link to an unknown or trashed app never falls back to another app.
  const unavailable = appNav.status === 'unavailable' || appNav.status === 'failed';
  const missing = (title: string) => <AppUnavailable title={title} apps={apps} />;
  const panels: AdminShellPanel[] = [
    { id: 'apps', description: 'List apps', nav: { label: 'Apps', order: 2 },
      render: () => <Suspense fallback={<p role="status">{t('Loading…')}</p>}><AppsPage useAppsHook={() => apps} /></Suspense> },
    // The full-screen chat: the same assistant as the side panel, listing chats from every app.
    { id: 'chat', description: 'Chat with the Jenzi agent full screen', nav: { label: 'Chat', order: 3 },
      render: () => <section className="admin-chat-dock is-page" aria-label="Chat" data-jini-tip-bounds="">
          <AssistantDock key="agent-page" open page close={chatPage.leave} onReply={onReply} onSettled={onSettled}
            onTerminalAction={onTerminalAction} repairSender={repairSender} appChats={appChats} />
        </section> },
    { id: 'workspace', description: 'Build apps', render: () => unavailable ? missing('Workspace') : activeApp
      ? <WorkspaceWithPreview key={activeApp.id} app={activeApp} refreshApps={apps.refresh} previewWindow={previewWindow} renameApp={apps.rename}
          onRepair={repairPreview}
          terminal={<WorkspaceTerminal appId={activeApp.id} />}
          route={route} replaceRoute={appPage.replace}
          initialWorkspace={workspaceReply?.id === activeApp.id ? workspaceReply.reply?.workspace : undefined}
          agentUpdate={workspaceReply?.id === activeApp.id ? workspaceReply : undefined}
        />
      : <section className="jini-page overview-page"><PageHeader title="Workspace" />
          <div className="dash-panel empty-state">
            <p role={apps.loading ? 'status' : undefined}>{apps.loading ? 'Loading…' : 'Choose an app to open its workspace.'}</p>
            {!apps.loading && <a className="text-link" href="/apps"
              {...agentHandle({ handle: 'workspace-choose-app' }, { role: 'link', label: 'Go to Apps' })}>Go to Apps <RemixIcon name="arrow-right-line" size={16} /></a>}
          </div>
        </section> },
    // Reached from the app tab's "Expo" row, so it has no Jenzi-tab link of its own (owner 12-10).
    { id: 'expo', description: 'Open the selected app on your phone with Expo Go',
      render: () => unavailable ? missing('Expo') : activeApp ? <ExpoPage key={activeApp.id} app={activeApp} appLabel={activeAppLabel} draft={text => void draftInChat(activeApp.id, text)} />
        : <section className="jini-page"><PageHeader title="Expo" />
            <p role={apps.loading ? 'status' : undefined}>{apps.loading ? t('Loading…') : 'Choose an app to open it on your phone.'}</p>
            {!apps.loading && <a className="text-link" href="/apps"
              {...agentHandle({ handle: 'expo-choose-app' }, { role: 'link', label: 'Go to Apps' })}>Go to Apps <RemixIcon name="arrow-right-line" size={16} /></a>}
          </section> },
    { id: 'design', description: 'Design app screens',
      render: () => unavailable ? missing('Design canvas') : <Suspense fallback={<p role="status">Opening Design…</p>}><Design
        apps={apps.apps} id={activeApp?.id} appLabel={activeAppLabel} route={route} boardId={query.get('board') ?? undefined}
        screenId={query.get('screen') ?? undefined} navigate={appPage.open} replaceRoute={appPage.replace} openDraft={openDesignDraft} /></Suspense> },
    ...buildAddOnPanels({ focusedPlugin: query.get('plugin') ?? undefined, requestedTab: query.get('tab'), onRefresh: subscribePluginRefresh, loadingLabel: t('Loading…') }),
    { id: 'settings', description: 'Manage Jenzi preferences', nav: { label: 'Settings', group: administration, order: 10 },
      render: () => <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
        <SettingsPage interfaceSettings={interfaceSettings} tab={query.get('tab')} replaceRoute={replaceRoute} />
      </Suspense> },
    { id: 'appearance', description: 'Change how Jenzi looks', nav: { label: 'Appearance', group: administration, order: 15 },
      render: () => <Appearance tab={query.get('tab')} replaceRoute={replaceRoute} /> },
    { id: 'secrets', description: 'Manage app and project credentials', nav: { label: 'Secrets', group: administration, order: 20 },
      render: () => unavailable || appRef === '' ? missing('Secrets')
        : appRef && !routeApp && !appIdPattern.test(appRef) ? <p role="status">{t('Loading…')}</p>
        : <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
          <Secrets appId={routeApp?.id ?? appRef} appName={selectedAppLabel(routeApp, apps.apps)} />
          {appNav.status === 'ready' && appNav.app && routeApp && !appNav.app.facesError && <>
            <PublishingDestinations key={appNav.app.id} id={appNav.app.id} web={hasReactWeb(appNav.app)} />
            {mobileStoreFixture(appNav.app) && <StorePublishingPage key={appNav.app.id} id={appNav.app.id} />}
          </>}
        </Suspense> },
    { id: 'media', description: 'Manage the app’s uploaded files', render: () => appNav.app && !appNav.app.facesError
      ? <Suspense fallback={<p role="status">Loading media…</p>}><AppMediaPage key={appNav.app.id} appId={appNav.app.id} /></Suspense>
      : appNav.status === 'loading' ? <p role="status">{t('Loading…')}</p> : missing('Media') },
    { id: 'app-admin', description: 'The app’s own local Admin',
      render: () => appNav.app ? <AppAdminPage app={appNav.app} section={appAdminSection(query.get('section'))}
        local={query.get('local') === '1'} entry={query.get('entry') ?? undefined} navigate={appPage.open} renameApp={apps.rename} />
        : appNav.status === 'loading' ? <p role="status">{t('Loading…')}</p> : missing('App admin') },
    { id: 'observability', description: 'Read local incidents and tool gaps',
      nav: { label: 'Observability', group: administration, order: 25 },
      render: () => <Suspense fallback={<p role="status">Opening Observability…</p>}>
        <Observability tabId={query.get('tab')} />
      </Suspense> },
    { id: 'trash', description: 'Restore or permanently delete removed work', nav: { label: 'Trash', group: administration, order: 30 },
      render: () => <Suspense fallback={<p role="status">{t('Loading…')}</p>}><Trash /></Suspense> },
    { id: 'dashboard', description: 'Dashboard', nav: { label: 'Dashboard', order: 0 }, render: dashboard },
    { id: 'agent-chat', description: 'Chat with the Jenzi agent', render: dashboard },
  ];
  useDocumentTitle(pageTitle(pathname, { navNames: Object.fromEntries(panels.map(panel => [panel.id, panel.nav?.label])),
    appName: unavailable ? undefined : activeApp?.name, translate: t }));
  return <PhoneReportProvider value={stageReport}>
  <AdminShell title="Jenzi" apiBase="/api" workspace={workspaceScope} adminBase=""
    defaultPanelId="dashboard" railStorageKey={pillNavigation ? 'jenzi-shell-sidebar-pill' : 'jenzi-shell-sidebar'} railDefaultCollapsed={pillNavigation}
    navigation={panelNavigation} panels={panels.map(recoverPanel)} labels={labels} translateNav={translateNav} colorScheme={colorMode}
    useHostSession={useLocalSession} useThemeHook={useShellTheme}
    themeEnvironment={themeEnvironment}
    slots={{ login: () => null, sidebar: (args) => <ShellSidebar {...args} appNav={appNav} colorMode={colorMode} railLabels={shellLabels} />,
      topbar: <PageBar chatOpen={chatOpen && !chatPage.page} toggleChat={chatPage.page ? chatPage.leave : chatOpen ? closeChat : openChat}
        memory={<ObservabilityMemorySlot apps={apps.apps} />} />,
      assistantAside: chatPage.page ? undefined : <>
        <aside ref={dockRef} className="admin-chat-dock"
          hidden={!chatOpen} inert={!chatOpen} tabIndex={-1} aria-label="Assistant" data-jini-tip-bounds="">
          {/* A closed dock waits for the app: mounted for the main chat first, it reads everything again for the app's. */}
          {(chatOpen || !findingApp) && <AssistantDock key={dockApp?.id ?? 'agent'} app={dockApp} findingApp={findingApp} open={chatOpen} close={closeChat}
            onReply={onReply} onSettled={onSettled} onTerminalAction={onTerminalAction} repairSender={repairSender}
            draftTarget={draftTarget} appChats={dockApp ? undefined : appChats} />}
          {draftFailure && <p role="alert" className="page-error draft-failure">{draftFailure}</p>}
        </aside>
        {(!chatOpen || !interfaceSettings.hideChatFabWhileOpen) && <ChatFab ref={fabRef} open={chatOpen} onToggle={chatOpen ? closeChat : openChat} positionStorageKey="jenzi-chat-fab" avoidBottomPx={0} avoidRightPx={0} reserveSpace={!chatOpen} />}
      </> }}
  /></PhoneReportProvider>;
}
