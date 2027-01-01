import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useAdminTheme, type AdminShellSessionController } from '@jini-ai/admin/react/shell';
import { getAgentModelContext } from '@jini-ai/agentic/dom';
import { isEscapeOwnedByInnerLayer } from '@jini-ai/admin/shell/lib/escape-owned-by-inner-layer';
import { orFallbackSync } from '@jini-ai/core/errors/idioms';
import { useT } from '@jini-ai/ui';
import { appByRoute, type AgentReply, type AppSummary } from '../shared/contracts';
import { shellCommitted } from './browser-telemetry';
import { addonsRoute, navigation, replacePluginAlias } from './history.hooks';
import { appWorkspacePath, useApps } from '../composition/slices/apps';
import { applyAdminTheme, defaultAdminTheme, resolveColorScheme } from '@jini-ai/ui/theme';
import { workspacePath } from '../shared/paths';
import { toolActionNotice } from '../shared/api';
import { addonsPaths, carriesAppId, pagePaths, shellPage } from '../shared/shell-pages';
import { ringPageOnChatLink } from '../shared/chat-arrival.mjs';

export { navigation } from './history.hooks';
const base = '';
const subscribe = (onChange: () => void) => navigation.subscribe({ base, onChange });
const readRoute = () => navigation.readRoute({ base });
const openApp = (app: AppSummary) => navigation.navigate({ base, routePath: appWorkspacePath(app) });
const localSession: AdminShellSessionController = {
  state: { status: 'authenticated', session: { user: { id: 'local', username: 'Local operator' } } },
  refresh: async () => {}, logout: async () => {},
};

export function useLocalSession() { return localSession; }

/** The open app chat registers its Preview repair sender for this window. */
export function useRepairSender() {
  return useRef<((viewId: string, offer: string) => Promise<void>) | null>(null);
}

/** A phone image belongs only to the app and thread selected at the click. */
export function usePhoneReport(appId: string | undefined, dockId: string | undefined, openChat: () => void) {
  const [draft, setDraft] = useState<{ id: string; failure?: string }>();
  // The notice belongs to the chat it failed in.
  if (draft && draft.id !== dockId) setDraft(undefined);
  const draftFailure = draft?.id === dockId ? draft?.failure : undefined;
  const draftTarget: {
    current: ((text: string, image?: File) => Promise<void>) | null;
    opened?: (appId: string) => Promise<boolean>;
  } = useRef<((text: string, image?: File) => Promise<void>) | null>(null);
  /** Opens the dock and returns the message box of the app's chat, once that chat is shown. */
  async function openDraftBox(id: string) {
    openChat();
    // A dock opened just now may still be finding the app's chat.
    if (draftTarget.opened && !await draftTarget.opened(id)) throw new Error('The active conversation changed.');
    if (!draftTarget.current) throw new Error('Wait for this app’s assistant to open.');
    return draftTarget.current;
  }
  /** A screen's suggested request. It is added after anything already typed, and never sent. */
  async function draftInChat(id: string, text: string) {
    const attempt = { id };
    setDraft(attempt);
    try { await (await openDraftBox(id))(text); }
    catch (error) {
      console.warn('[Jenzi] The draft was not added to the chat', error);
      const failure = toolActionNotice(error, 'Could not add the draft to the chat. Try again.', 'DRAFT_NOT_ADDED');
      setDraft(current => current === attempt ? { id, failure } : current);
    }
  }
  function openDesignDraft(id: string, text: string) {
    navigation.navigate({ base, routePath: workspacePath(id) });
    void draftInChat(id, text);
  }
  async function stageReport(id: string, text: string, capture: () => Promise<File | undefined>) {
    if (appId !== id || dockId !== id) throw new Error('Open the matching app first.');
    const stage = await openDraftBox(id);
    const image = await capture();
    if (draftTarget.current !== stage) throw new Error('The active conversation changed.');
    await stage(text, image);
  }
  return { draftTarget, stageReport, draftInChat, openDesignDraft, draftFailure };
}

export function useOwnerSidebarAgent(userId: string) {
  return useMemo(() => {
    const isEnabled = () => userId === 'local' && window.top === window &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
    if (!isEnabled()) return undefined;
    const modelContext = getAgentModelContext({ host: { candidates: () => [
      'modelContext' in document ? document.modelContext : undefined,
      'modelContext' in navigator ? navigator.modelContext : undefined,
    ] } });
    return modelContext ? { modelContext, isEnabled } : undefined;
  }, [userId]);
}

const dockOpenKey = 'jenzi-shell-dock-open';

/** Reload this tab's dock without adopting another tab's open/closed state. */
export function useDockOpen(forceOpen: boolean) {
  const [open, setOpen] = useState(() => {
    if (forceOpen) return true;
    try { return sessionStorage.getItem(dockOpenKey) === 'true'; }
    catch { return false; }
  });
  const update = useCallback((next: boolean) => {
    setOpen(next);
    try { sessionStorage.setItem(dockOpenKey, String(next)); }
    catch { /* The current window still reflects the action. */ }
  }, []);
  return [open, update] as const;
}

/**
 * Mark the content landmark when the skip link moved focus there, so only that keyboard jump rings
 * the page heading. Route changes and clicks also focus the landmark and must stay quiet.
 */
export function useSkipLinkFocus() {
  useEffect(() => {
    const mark = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.jini-admin-skip-link')) return;
      const main = document.querySelector<HTMLElement>('.jini-admin-content');
      if (!main) return;
      main.dataset.skipTarget = '';
      main.addEventListener('blur', () => { delete main.dataset.skipTarget; }, { once: true });
    };
    document.addEventListener('click', mark, true);
    return () => document.removeEventListener('click', mark, true);
  }, []);
}

export function useChatLinkArrival() {
  useEffect(() => ringPageOnChatLink(document), []);
}

/** The pages share one scroller, so a new page starts at its top. Tabs and app picks keep the place. */
export function usePageScrollReset(pathname: string) {
  useLayoutEffect(() => {
    const main = document.querySelector('.jini-admin-content');
    if (main) main.scrollTop = 0;
  }, [pathname]);
}

export function useDocumentTitle(title: string) {
  useEffect(() => { document.title = title; }, [title]);
}

export function useShell() {
  const route = useSyncExternalStore(subscribe, readRoute);
  useEffect(() => shellCommitted(route), [route]);
  const pathname = new URL(route, window.location.origin).pathname.replace(/\/+$/, '') || '/';
  const apps = useApps({ openApp, route: pathname });
  const query = new URL(route, window.location.origin).searchParams;
  const requestedId = query.get('app');
  const providerId = query.get('plugin');
  const [lastId, setLastId] = useState(() => sessionStorage.getItem('jenzi-current-app'));
  const activeApp = appByRoute(apps.apps, requestedId ?? lastId);
  const activeId = activeApp?.id;
  useEffect(() => {
    const { redirectPath } = addonsRoute(route);
    if (redirectPath) navigation.navigate({ base, routePath: redirectPath }, { replace: true });
  }, [route]);
  useEffect(() => {
    if (pathname !== '/admin/addons/plugins') return;
    // Jini's shared linked-state lock navigates on its own fixed admin base.
    replacePluginAlias(pagePaths.plugins + (providerId ? '?plugin=' + encodeURIComponent(providerId) : ''));
  }, [pathname, providerId]);
  useEffect(() => {
    if (pathname !== '/board') return;
    // Old task links name a project. Retire the task selection without adding a history entry.
    navigation.navigate({ base, routePath: requestedId ? workspacePath(requestedId) : pagePaths.workspace }, { replace: true });
  }, [pathname, requestedId]);
  useEffect(() => {
    if (!requestedId || !activeId) return;
    sessionStorage.setItem('jenzi-current-app', activeId);
    setLastId(activeId);
  }, [activeId, requestedId]);
  return { apps, activeApp, pathname, route, hasSelection: Boolean(requestedId ?? lastId) };
}

/** Keep the address readable when page controls generate a route using the app's internal ID. */
export function useAppPageNavigation(ref: string | undefined, appId: string | undefined) {
  return useMemo(() => {
    function navigate(routePath: string, replace = false) {
      const url = new URL(routePath, window.location.origin);
      if (ref && appId && ref !== appId && carriesAppId(shellPage(url.pathname)) && url.searchParams.get('app') === appId) {
        url.searchParams.set('app', ref);
        routePath = url.pathname + url.search + url.hash;
      }
      navigation.navigate({ base, routePath }, { replace });
    }
    return { open: (path: string) => navigate(path), replace: (path: string) => navigate(path, true) };
  }, [ref, appId]);
}

export const themeEnvironment = {
  target: document.documentElement,
  document,
  matchMedia: (query: string) => window.matchMedia(query),
};

// Jini applies only the color scheme; the design system comes from the Appearance feature.
const themeKit = { applyAdminTheme, defaultAdminTheme, resolveColorScheme };

export const useShellTheme: typeof useAdminTheme = (scope, options) =>
  useAdminTheme(scope, { ...options, useThemeKit: () => themeKit });

export function useTranslatedNav(groupIds: ReadonlyMap<string | undefined, string>) {
  const t = useT();
  return useCallback<NonNullable<import('@jini-ai/admin/react/shell').AdminShellHostProps['translateNav']>>(({ groups }) =>
    groups.map(({ label, items }) => ({ id: groupIds.get(label) ?? `group:${label}`, label: label && t(label), items: items.map(item => ({
      ...item, label: t(item.label), href: Object.hasOwn(addonsPaths, item.id) ? addonsPaths[item.id as keyof typeof addonsPaths] : item.href,
    })) })), [groupIds, t]);
}

const visibleLayers = {
  querySelector: (selector: string) =>
    [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length > 0) ?? null,
};
const administrationPaths = new Set<string>([pagePaths.settings, pagePaths.appearance, pagePaths.secrets, pagePaths.trash,
  pagePaths.plugins, pagePaths['agent-plugins'], pagePaths.skills, pagePaths.connectors, pagePaths.integrations, '/integrations', pagePaths.observability]);

const pluginRefreshEvent = 'jenzi:plugins-refresh';
export function subscribePluginRefresh(listener: () => void) {
  window.addEventListener(pluginRefreshEvent, listener);
  return () => window.removeEventListener(pluginRefreshEvent, listener);
}

/** What the Dashboard chat list needs to show recent chats from every app and open one in its app. */
export function useAppChatLinks(apps: readonly AppSummary[], openRoute: (route: string) => void) {
  return useMemo(() => ({
    apps: apps.map(({ id, name }) => ({ id, name })),
    open: (appId: string) => {
      const app = apps.find(({ id }) => id === appId);
      openRoute(app ? appWorkspacePath(app) : workspacePath(appId));
    },
  }), [apps, openRoute]);
}

/**
 * The full-screen Chat page (`/chat`) replaces the docked panel. "Back to side panel" returns to the
 * last page that was not Chat, with the dock open, so the two views never run side by side.
 */
export function useChatPage(pathname: string, route: string, openRoute: (route: string) => void, openChat: () => void) {
  const page = pathname === pagePaths.chat;
  const [returnTo, setReturnTo] = useState<string>(pagePaths.dashboard);
  useEffect(() => {
    if (!page) setReturnTo(route);
  }, [page, route]);
  const leave = useCallback(() => {
    openChat();
    openRoute(returnTo);
  }, [openChat, openRoute, returnTo]);
  return { page, leave };
}

/** Escape inside an open section of a page closes that section and returns focus to its heading.
 * It listens on the body: after the page's own handlers and before the shell's close-chat handler. */
export function useEscapeClosesSection() {
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const section = (event.target as Element).closest('details[open]:not([data-escape="keep"])');
      if (!(section instanceof HTMLDetailsElement) || section.closest('.admin-chat-dock, dialog, [role="dialog"]')) return;
      event.preventDefault();
      section.open = false;
      section.querySelector('summary')?.focus();
    };
    document.body.addEventListener('keydown', close);
    return () => document.body.removeEventListener('keydown', close);
  }, []);
}

export function useShellDock(pathname: string, workspaceApp: AppSummary | undefined, refresh: () => void) {
  // Settings, Secrets, Trash and the Add-ons pages are interruptions, not a switch to another project's chat.
  const [lastProject, setLastProject] = useState(workspaceApp);
  const administration = administrationPaths.has(pathname);
  const dockApp = workspaceApp ?? (administration ? lastProject : undefined);
  const workspaceId = dockApp?.id;
  useEffect(() => {
    if (workspaceApp || !administration) setLastProject(workspaceApp);
  }, [workspaceApp, administration]);
  const [chatOpen, setChatOpen] = useDockOpen(pathname === '/agent-chat');
  const [workspaceReply, setWorkspaceReply] = useState<{ id: string; reply?: AgentReply }>();
  const dockRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const openChat = useCallback(() => {
    setChatOpen(true);
    if (!dockRef.current?.hidden) dockRef.current?.focus();
  }, [setChatOpen]);
  const closeChat = useCallback(() => {
    // Focus moves to the chat button only when closing would otherwise lose it.
    const from = document.activeElement;
    const losing = !from || from === document.body || !!dockRef.current?.contains(from);
    setChatOpen(false);
    if (losing) requestAnimationFrame(() => fabRef.current?.focus());
  }, [setChatOpen]);
  useEffect(() => {
    if (pathname !== pagePaths['agent-chat']) return;
    openChat();
    // Keep existing bookmarks, with one canonical Dashboard history entry and the same dock.
    navigation.navigate({ base, routePath: pagePaths.dashboard }, { replace: true });
  }, [openChat, pathname]);
  const chatPage = pathname === pagePaths.chat;
  useEffect(() => {
    if (!chatOpen || chatPage) return;
    dockRef.current?.focus();
    // Record ownership before a document-level picker listener closes its non-modal portal.
    const owned = new WeakSet<KeyboardEvent>();
    const recordOwner = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (visibleLayers.querySelector('.jini-runtime-popover, .jini-dock-settings-menu, .jini-conv-menu, .jini-conv-rename, .design-popover:popover-open') ||
        isEscapeOwnedByInnerLayer({ key: event.key, defaultPrevented: event.defaultPrevented, root: visibleLayers, orFallbackSync }))) {
        owned.add(event);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || owned.has(event)) return;
      // Escape typed into a page's own field is about that field, not about the chat beside the page.
      const target = event.target as Element;
      if (!dockRef.current?.contains(target) && target.matches('input, textarea, select, [contenteditable="true"]')) return;
      closeChat();
    };
    document.addEventListener('keydown', recordOwner, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', recordOwner, true);
      document.removeEventListener('keydown', escape);
    };
  }, [chatOpen, chatPage, closeChat]);
  const onReply = useCallback((reply: AgentReply) => {
    if (reply.app) refresh();
    if (workspaceId && reply.workspace) setWorkspaceReply({ id: workspaceId, reply });
  }, [workspaceId, refresh]);
  const onSettled = useCallback(() => {
    window.dispatchEvent(new Event(pluginRefreshEvent));
    if (workspaceId) setWorkspaceReply({ id: workspaceId });
    else refresh();
  }, [workspaceId, refresh]);
  return { dockApp, chatOpen, openChat, closeChat,
    workspaceReply, dockRef, fabRef, onReply, onSettled };
}
