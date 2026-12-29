import connectorDirectory from './connector-directory.json' with { type: 'json' };
import { workspacePath } from './paths.ts';

export const workbenchTabs = ['Code', 'Diff', 'Preview'] as const;
type WorkbenchTab = typeof workbenchTabs[number];
export type WorkbenchTabId = Lowercase<WorkbenchTab>;

export const addonsPaths = { skills: '/addons/skills', connectors: '/addons/connectors', integrations: '/addons/integrations' } as const;

export const pagePaths = {
  dashboard: '/', apps: '/apps', 'agent-chat': '/agent-chat', chat: '/chat', workspace: '/workspace',
  design: '/design', media: '/media', settings: '/settings', appearance: '/appearance', secrets: '/secrets', trash: '/trash', 'app-admin': '/app-admin',
  expo: '/expo', observability: '/observability', plugins: '/plugins', 'agent-plugins': '/agent-plugins', ...addonsPaths,
} as const;
export type PageId = keyof typeof pagePaths;
export const isAppPage = (page: PageId) => page === 'workspace' || page === 'design';
/** Pages whose ?app= names the app they show: the app pages plus an app's own Secrets and Admin. */
export const carriesAppId = (page: PageId) => isAppPage(page) || page === 'secrets' || page === 'app-admin' || page === 'expo' || page === 'media';
export const shippingPath = (id: string) => pagePaths.secrets + '?app=' + encodeURIComponent(id);
/** The app's Expo page: its phone QR and how to open it with Expo Go. */
export const expoPath = (id: string) => pagePaths.expo + '?app=' + encodeURIComponent(id);
/** The app's own Admin, one page per section. */
export const appAdminSections = ['people', 'content', 'database', 'settings'] as const;
export type AppAdminSection = typeof appAdminSections[number];
export const appAdminSection = (value: unknown) => appAdminSections.find(section => section === value);
export const appAdminPath = (id: string, section: AppAdminSection, local = false, entry?: string) =>
  `${pagePaths['app-admin']}?app=${encodeURIComponent(id)}&section=${section}${local ? '&local=1' : ''}` +
  (section === 'content' && entry !== undefined ? `&entry=${encodeURIComponent(entry)}` : '');
/** Settings tabs, in page order. `?tab=` deep-links one; anything else opens Language. */
export const settingsTabs = ['language', 'interface', 'agents', 'storage', 'about'] as const;
export type SettingsTab = typeof settingsTabs[number];
export const settingsTab = (value: unknown) => settingsTabs.find(tab => tab === value);
/** The `?tab=` ids each Jenzi page reads, in page order. shell.open_page offers these, so keep them the same as the page's own tabs. */
export const connectorTabs = { external: 'external-mcp', discover: 'discover' } as const;
type ConnectorContentTab = { id: string; label: string; title: string; content: string };
export const connectorContentTabs: readonly ConnectorContentTab[] = connectorDirectory.tabs;

export const pageTabs: Partial<Record<PageId, readonly string[]>> = {
  settings: settingsTabs, appearance: ['ui', 'themes', 'files'], plugins: ['installed', 'downloaded', 'add'],
  'agent-plugins': ['installed', 'downloaded', 'add'], skills: ['skills', 'add'], connectors: [...Object.values(connectorTabs), ...connectorContentTabs.map(({ id }) => id)],
};
export type PageSelection = { type: 'file' | 'board' | 'screen'; id: string };
export type PageContext = {
  route: string; page: PageId; appId?: string; tab?: WorkbenchTabId;
  file?: string; boardId?: string; screenId?: string; selection?: PageSelection;
};

export const workbenchTab = (value: unknown) => typeof value === 'string'
  ? workbenchTabs.find(tab => tab.toLowerCase() === value.toLowerCase()) : undefined;
export const workbenchTabId = <Tab extends WorkbenchTab>(tab: Tab) => tab.toLowerCase() as Lowercase<Tab>;

export function workspaceLandingPath(id: string, tab?: WorkbenchTab, file?: string) {
  const query = new URLSearchParams();
  if (tab) query.set('tab', workbenchTabId(tab));
  if (file) query.set('file', file);
  return workspacePath(id) + (query.size ? '&' + query : '');
}

export const workspacePhonePath = (id: string) => workspaceLandingPath(id, 'Preview') + '&phone=1';

export function codeCitationPath(id: string, { path, start, end }: { path: string; start?: number; end?: number }) {
  return workspaceLandingPath(id, 'Code', path) + (start ? `&lines=${start}-${end ?? start}` : '');
}

export function lineSelection(source: string, lines: string) {
  const match = /^([1-9]\d{0,7})-([1-9]\d{0,7})$/.exec(lines);
  if (!match) return;
  const first = Number(match[1]);
  const last = Number(match[2]);
  const rows = source.split('\n');
  if (last < first || last > rows.length) return;
  const from = first === 1 ? 0 : rows.slice(0, first - 1).join('\n').length + 1;
  return { first, from, to: from + rows.slice(first - 1, last).join('\n').length };
}

export function shellPage(path: string): PageId {
  if (path === '/integrations') return 'connectors';
  return (Object.keys(pagePaths) as PageId[]).find(page => pagePaths[page] === path) ?? 'dashboard';
}

/** Names for the pages that have no sidebar link of their own. */
const unlistedPageNames: Partial<Record<PageId, string>> = { workspace: 'Workspace', design: 'Design canvas', expo: 'Expo', media: 'Media', 'app-admin': 'App admin' };
/** The browser tab's title: the open app's name in its workspace, else the page's sidebar name. */
export function pageTitle(path: string, { navNames, appName, translate }: {
  navNames: Readonly<Record<string, string | undefined>>; appName?: string | undefined; translate: (name: string) => string;
}) {
  const page = shellPage(path);
  const name = page === 'workspace' && appName ? appName : translate(navNames[page] ?? unlistedPageNames[page] ?? 'Dashboard');
  return name + ' · Jenzi';
}
