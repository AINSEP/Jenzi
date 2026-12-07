import { workspacePath } from './paths.ts';

export const workbenchTabs = ['Code', 'Diff', 'Preview'] as const;
type WorkbenchTab = typeof workbenchTabs[number];
export type WorkbenchTabId = Lowercase<WorkbenchTab>;

export const pagePaths = {
  dashboard: '/', apps: '/apps', 'agent-chat': '/agent-chat', workspace: '/workspace',
  design: '/design', templates: '/templates', settings: '/settings', appearance: '/appearance', secrets: '/secrets', trash: '/trash', 'app-admin': '/app-admin',
  plugins: '/plugins', integrations: '/integrations',
} as const;
export type PageId = keyof typeof pagePaths;
export const isAppPage = (page: PageId) => page === 'workspace' || page === 'design';
/** Pages whose ?app= names the app they show: the app pages plus an app's own Secrets and Admin. */
export const carriesAppId = (page: PageId) => isAppPage(page) || page === 'secrets' || page === 'app-admin';
/** The app's own Admin, one page per section. Not built yet: each page says what it will hold. */
export const appAdminSections = ['people', 'content', 'database', 'settings'] as const;
export type AppAdminSection = typeof appAdminSections[number];
export const appAdminSection = (value: unknown) => appAdminSections.find(section => section === value);
export const appAdminPath = (id: string, section: AppAdminSection) =>
  `${pagePaths['app-admin']}?app=${encodeURIComponent(id)}&section=${section}`;
/** Settings tabs, in page order. `?tab=` deep-links one; anything else opens Language. */
export const settingsTabs = ['language', 'interface', 'agents', 'about'] as const;
export type SettingsTab = typeof settingsTabs[number];
export const settingsTab = (value: unknown) => settingsTabs.find(tab => tab === value);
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

export function shellPage(path: string): PageId {
  return (Object.keys(pagePaths) as PageId[]).find(page => pagePaths[page] === path) ?? 'dashboard';
}
