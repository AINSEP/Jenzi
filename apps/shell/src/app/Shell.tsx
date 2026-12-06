import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { AdminShell, type AdminShellLabels, type AdminShellPanel, type AdminShellSidebarArgs } from '@jini-ai/admin/react/shell';
import { requestAssistantPrompt } from '@jini-ai/admin/shell/lib/assistant-prompt-bus';
import { ChatFab } from '@jini-ai/admin/shell/components/ChatFab/ChatFab';
import { isEscapeOwnedByInnerLayer } from '@jini-ai/admin/shell/lib/escape-owned-by-inner-layer';
import { orFallbackSync } from '@jini-ai/core/errors/idioms';
import { RemixIcon } from '@jini-ai/ui';
import { defaultAdminTheme } from '@jini-ai/ui/theme';
import { IconButton } from '@jini-ai/ui-kit/react';
import { AppRows, AppsPage } from '../features/apps';
import { AssistantDock } from '../features/chat';
import { DockKit } from '../features/chat/kit';
import { BoardResult } from '../features/board';
import { Workspace, usePreviewWindow, useWorkspace } from '../features/workspace';
import { PageHeader } from '../shared/PageHeader';
import { workspacePath } from '../shared/paths';
import { invoke } from '../shared/api';
import type { AgentReply } from '../shared/contracts';
import { navigation, themeEnvironment, themePreferenceStore, useDockOpen, useLocalSession, useShell, useShellTheme } from './hooks';

const labels: AdminShellLabels = {
  navigation: 'Jenzi navigation', openNavigation: 'Open navigation', closeNavigation: 'Close navigation',
  skipToContent: 'Skip to content', loading: 'Loading Jenzi…', sessionError: 'Jenzi could not open',
  retry: 'Retry', expandSidebar: 'Expand sidebar', collapseSidebar: 'Collapse sidebar', soon: 'Coming soon',
};
const Design = lazy(() => import('../features/design'));
const openRoute = (routePath: string) => navigation.navigate({ base: '', routePath });
const replaceRoute = (routePath: string) => navigation.navigate({ base: '', routePath }, { replace: true });
const vibeGroup = 'Vibe coding';
const workspaceScope = { id: 'local' };
const navIcons: Readonly<Record<string, string>> = {
  design: 'palette-line', board: 'task-line', apps: 'apps-2-line', workspace: 'code-box-line',
  dashboard: 'dashboard-line', 'agent-chat': 'chat-3-line',
};
const visibleLayers = {
  querySelector: (selector: string) =>
    [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length > 0) ?? null,
};

/** Use the shared sidebar's active and rail behavior with Jini's RemixIcon renderer. */
function SidebarItems({ groups, openChat }: Pick<SidebarNavProps, 'groups'> & { openChat: () => void }) {
  const { railTooltipProps } = useSidebar();
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item, { active, href }) =>
    item.id === 'agent-chat' ? <button type="button" className="cms-item cms-chat-action"
      onClick={openChat} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id]} size={16} /><span>{item.label}</span>
    </button> : <a className={active ? 'cms-item active' : 'cms-item'} href={href}
      aria-current={active ? 'page' : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id] ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  return <Sidebar.Nav groups={groups} collapsibleGroups={[vibeGroup]} renderItem={renderItem} />;
}

/** Compose Jini's sidebar slots in the order used by Tovu's admin shell. */
function ShellSidebar({ sidebarProps, setDrawerOpen, nav, appearance, openChat }: AdminShellSidebarArgs & { openChat: () => void }) {
  const isDark = appearance?.resolved === 'dark';
  const themeLabel = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  return <Sidebar {...sidebarProps}>
    <Sidebar.MobileHeader title="Navigation" onClose={() => setDrawerOpen(false)} />
    <a className="sidebar-brand" href="/">
      <span className="brand-mark" aria-hidden="true"><RemixIcon name="code-s-slash-line" size={17} /></span>
      <span>Jenzi</span>
    </a>
    <SidebarItems groups={nav} openChat={() => { setDrawerOpen(false); openChat(); }} />
    <Sidebar.RailToggle expandLabel={labels.expandSidebar} collapseLabel={labels.collapseSidebar} />
    <Sidebar.Footer>
      {appearance && <IconButton label={themeLabel} variant="ghost" className="theme-button"
        onPress={() => appearance.setPreference({ preference: isDark ? 'light' : 'dark' })}>
        <RemixIcon name={isDark ? 'sun-line' : 'moon-line'} size={16} />
      </IconButton>}
    </Sidebar.Footer>
  </Sidebar>;
}

function Dashboard({ apps, openChat }: { apps: ReturnType<typeof useShell>['apps']; openChat: () => void }) {
  return <section className="jini-page overview-page">
    <PageHeader title="Dashboard" description="Build and preview React and Expo apps in your local workspace." />
    <div className="dashboard-actions">
      <a className="dash-panel dashboard-action" href="/apps">
        <span className="app-icon primary-icon"><RemixIcon name="code-s-slash-line" size={20} /></span>
        <span><strong>Vibe coding</strong><small>Create or reopen an app.</small></span>
        <RemixIcon name="arrow-right-line" className="row-arrow" size={16} />
      </a>
      <button type="button" className="dash-panel dashboard-action dashboard-chat-action" onClick={openChat}>
        <span className="app-icon"><RemixIcon name="chat-3-line" size={19} /></span>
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

export function Shell({ useShellHook = useShell }: { useShellHook?: typeof useShell } = {}) {
  const { apps, activeApp, pathname, route } = useShellHook();
  const query = new URLSearchParams(route.split('?')[1]);
  const workspaceApp = ['/workspace', '/design', '/board'].includes(pathname) ? activeApp : undefined;
  const workspaceId = workspaceApp?.id;
  const previewWindow = usePreviewWindow();
  const [chatOpen, setChatOpen] = useDockOpen(pathname === '/agent-chat');
  const [expanded, setExpanded] = useState(false);
  const [workspaceReply, setWorkspaceReply] = useState<{ id: string; reply?: AgentReply }>();
  const dockRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const openChat = useCallback(() => {
    setChatOpen(true);
    if (!dockRef.current?.hidden) dockRef.current?.focus();
  }, [setChatOpen]);
  const openDesignDraft = useCallback((id: string, text: string) => {
    openRoute(workspacePath(id));
    openChat();
    requestAssistantPrompt({ text });
  }, [openChat]);
  const closeChat = useCallback(() => {
    setChatOpen(false);
    requestAnimationFrame(() => fabRef.current?.focus());
  }, [setChatOpen]);
  useEffect(() => {
    if (pathname === '/agent-chat') openChat();
  }, [openChat, pathname]);
  useEffect(() => {
    if (!chatOpen) return;
    dockRef.current?.focus();
    // Record ownership before a document-level picker listener closes its non-modal portal.
    const owned = new WeakSet<KeyboardEvent>();
    const recordOwner = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (visibleLayers.querySelector('.jini-runtime-popover, .jini-dock-settings-menu, .jini-conv-menu, .jini-conv-rename') ||
        isEscapeOwnedByInnerLayer({ key: event.key, defaultPrevented: event.defaultPrevented, root: visibleLayers, orFallbackSync }))) {
        owned.add(event);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !owned.has(event)) closeChat();
    };
    document.addEventListener('keydown', recordOwner, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', recordOwner, true);
      document.removeEventListener('keydown', escape);
    };
  }, [chatOpen, closeChat]);
  const { refresh } = apps;
  const onReply = useCallback((reply: AgentReply) => {
    if (reply.app) refresh();
    if (workspaceId && reply.workspace) setWorkspaceReply({ id: workspaceId, reply });
  }, [workspaceId, refresh]);
  const onSettled = useCallback(() => {
    if (workspaceId) setWorkspaceReply({ id: workspaceId });
    else refresh();
  }, [workspaceId, refresh]);
  const dashboard = () => <Dashboard apps={apps} openChat={openChat} />;
  const panels: AdminShellPanel[] = [
    { id: 'apps', description: 'List apps', nav: { label: 'Apps', group: vibeGroup },
      render: () => <AppsPage useAppsHook={() => apps} /> },
    { id: 'workspace', description: 'Build apps', nav: { label: 'Workspace', group: vibeGroup }, render: () => activeApp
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
    { id: 'design', description: 'Design app screens', nav: { label: 'Design', group: 'Design' },
      render: () => <Suspense fallback={<p role="status">Opening Design…</p>}><Design
        apps={apps.apps} id={activeApp?.id} route={route} boardId={query.get('board') ?? undefined}
        screenId={query.get('screen') ?? undefined} navigate={openRoute} replaceRoute={replaceRoute} openDraft={openDesignDraft} /></Suspense> },
    { id: 'board', description: 'See linked app tasks', nav: { label: 'Board', group: vibeGroup },
      render: () => <BoardResult key={activeApp?.id} app={activeApp} route={route} taskId={query.get('task') ?? undefined} /> },
    { id: 'templates', description: 'Templates',
      render: () => <section className="jini-page"><PageHeader title="Templates" /></section> },
    { id: 'dashboard', description: 'Dashboard', nav: { label: 'Dashboard', order: 0 }, render: dashboard },
    { id: 'agent-chat', description: 'Chat with the Jenzi agent', nav: { label: 'Agent chat', order: 1 },
      render: dashboard },
  ];
  return <AdminShell title="Jenzi" apiBase="/api" workspace={workspaceScope} adminBase=""
    defaultPanelId="dashboard" railStorageKey="jenzi-shell-sidebar" navigation={navigation} panels={panels} labels={labels}
    useHostSession={useLocalSession} useThemeHook={useShellTheme} theme={defaultAdminTheme}
    themeEnvironment={themeEnvironment} themePreferenceStore={themePreferenceStore}
    slots={{ login: () => null, sidebar: (args) => <ShellSidebar {...args} openChat={openChat} />,
      assistantAside: <DockKit>
        <aside ref={dockRef} className={`admin-chat-dock${expanded ? ' is-expanded' : ''}`}
          hidden={!chatOpen} inert={!chatOpen} tabIndex={-1} aria-label="Assistant" data-jini-tip-bounds="">
          <AssistantDock key={workspaceId ?? 'agent'} app={workspaceApp} close={closeChat}
            expand={() => setExpanded((current) => !current)} expanded={expanded} onReply={onReply} onSettled={onSettled} />
        </aside>
        <ChatFab ref={fabRef} open={chatOpen} onToggle={chatOpen ? closeChat : openChat} positionStorageKey="jenzi-chat-fab" avoidBottomPx={0} avoidRightPx={0} />
      </DockKit> }}
  />;
}
