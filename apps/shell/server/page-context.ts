import { appIdPattern } from '../src/shared/contracts.ts';
import { isAppPage, shellPage, workbenchTab, workbenchTabId, type PageContext } from '../src/shared/shell-pages.ts';

const id = (value: unknown) => typeof value === 'string' && appIdPattern.test(value) ? value : undefined;
const file = (value: unknown) => typeof value === 'string' && /^[\w./-]{1,150}$/.test(value) ? value : undefined;
const task = (value: unknown) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value) ? value : undefined;

/** A caller-supplied snapshot, not authority to access another workspace or navigate. */
export function turnPageContext(value: unknown): PageContext | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (typeof input.route !== 'string' || input.route.length > 1000) return null;
  const path = input.route.split('?')[0];
  if (!/^\/(?!\/)[\w/-]*$/.test(path)) return null;
  const page = shellPage(path);
  const query = new URLSearchParams(input.route.slice(path.length));
  const clean = new URLSearchParams();
  for (const [key, normalize] of Object.entries({ app: id, board: id, screen: id, task, tab: workbenchTab, file })) {
    const parsed = normalize(query.get(key));
    if (isAppPage(page) && parsed !== undefined) clean.set(key, key === 'tab' ? parsed.toLowerCase() : parsed);
  }
  const context: PageContext = { page, route: path + (clean.size ? '?' + clean : ''), appId: isAppPage(page) ? id(input.appId) : undefined };
  if (page === 'workspace') {
    const tab = workbenchTab(input.tab);
    if (tab) context.tab = workbenchTabId(tab);
    if (tab === 'Code') context.file = file(input.file);
    if (context.file) context.selection = { type: 'file', id: context.file };
  } else if (page === 'design') {
    context.boardId = id(input.boardId);
    context.screenId = id(input.screenId);
    if (context.screenId) context.selection = { type: 'screen', id: context.screenId };
    else if (context.boardId) context.selection = { type: 'board', id: context.boardId };
  } else if (page === 'board') {
    context.taskId = task(input.taskId);
    if (context.taskId) context.selection = { type: 'task', id: context.taskId };
  }
  return context;
}
