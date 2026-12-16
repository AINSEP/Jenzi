import { appIdPattern, isEditableSourcePath, maxSourcePathLength } from '../src/shared/contracts.ts';
import { appAdminSection, carriesAppId, isAppPage, settingsTab, shellPage, workbenchTab, workbenchTabId, type PageContext } from '../src/shared/shell-pages.ts';

const id = (value: unknown) => typeof value === 'string' && appIdPattern.test(value) ? value : undefined;
const file = (value: unknown) => typeof value === 'string' && value.length <= maxSourcePathLength &&
  (isEditableSourcePath(value) || /^[\w./-]+$/.test(value)) ? value : undefined;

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
  for (const [key, normalize] of Object.entries({ app: id, board: id, screen: id, tab: workbenchTab, file })) {
    const parsed = normalize(query.get(key));
    if ((isAppPage(page) || key === 'app' && carriesAppId(page)) && parsed !== undefined) clean.set(key, key === 'tab' ? parsed.toLowerCase() : parsed);
  }
  const section = page === 'app-admin' ? appAdminSection(query.get('section')) : undefined;
  if (section) clean.set('section', section);
  if (section && query.get('local') === '1') {
    clean.set('local', '1');
    const entry = query.get('entry');
    if (section === 'content' && entry !== null && /^[\w-]{0,200}$/.test(entry)) clean.set('entry', entry);
  }
  const settings = page === 'settings' ? settingsTab(query.get('tab')) : undefined;
  if (settings) clean.set('tab', settings);
  const context: PageContext = { page, route: path + (clean.size ? '?' + clean : ''), appId: carriesAppId(page) ? id(input.appId) : undefined };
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
  }
  return context;
}
