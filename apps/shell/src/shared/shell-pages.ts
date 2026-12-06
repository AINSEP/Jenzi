import { workspacePath } from './paths.ts';

export const workbenchTabs = ['Code', 'Diff', 'Preview'] as const;
type WorkbenchTab = typeof workbenchTabs[number];
export type WorkbenchTabId = Lowercase<WorkbenchTab>;

export const pagePaths = {
  dashboard: '/', apps: '/apps', 'agent-chat': '/agent-chat', workspace: '/workspace',
  design: '/design', board: '/board', templates: '/templates', settings: '/settings', secrets: '/secrets', trash: '/trash',
} as const;
export type PageId = keyof typeof pagePaths;
export const isAppPage = (page: PageId) => page === 'workspace' || page === 'design' || page === 'board';
export type PageSelection = { type: 'file' | 'board' | 'screen' | 'task'; id: string };
export type PageContext = {
  route: string; page: PageId; appId?: string; tab?: WorkbenchTabId;
  file?: string; boardId?: string; screenId?: string; taskId?: string; selection?: PageSelection;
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

export function boardPath(id: string, taskId?: string) {
  return pagePaths.board + '?' + new URLSearchParams({ app: id, ...(taskId ? { task: taskId } : {}) });
}

export function shellPage(path: string): PageId {
  return (Object.keys(pagePaths) as PageId[]).find(page => pagePaths[page] === path) ?? 'dashboard';
}
