import { appKind, summaryFaces, type AppFaces, type AppSummary } from '../../src/shared/contracts.ts';
import { designPath, type OpenBoard } from '../../src/shared/design.ts';
import { pagePaths, workbenchTab, workbenchTabId, workspaceLandingPath, workspacePhonePath, type PageContext } from '../../src/shared/shell-pages.ts';
import type { bindAppDirectory } from '../composition/slices/apps.ts';
import type { DesignTools } from '../composition/slices/trash.ts';
import type { createProjects } from '../projects.ts';
import { BadRequest, string } from './inputs.ts';
import { asksToStay } from './navigation.ts';
import type { AgentToolScope } from './scope.ts';

export function createAppOpener({ apps, projects, design }: {
  apps: ReturnType<typeof bindAppDirectory>;
  projects: ReturnType<typeof createProjects>;
  design: DesignTools;
}) {
  const { designId } = design;
  function pageForTab({ tabName, tab }: { tabName: string | undefined; tab: ReturnType<typeof workbenchTab> }) {
    return tabName === 'design' ? 'design' : tabName === 'secrets' ? 'secrets' : tab ? 'workspace' : undefined;
  }

  function appOpenTab({ args, faces }: { args: Record<string, unknown>; faces: AppFaces }) {
    const tabName = typeof args.tab === 'string' ? args.tab.toLowerCase() : undefined;
    const tab = tabName === 'phone' ? 'Preview' : workbenchTab(tabName);
    const namedPage = pageForTab({ tabName, tab });
    if (tabName !== undefined && !namedPage) throw new BadRequest('Choose Code, Diff, Preview, Design, Phone, or Secrets.');
    if (tabName === 'phone' && !faces.mobile) throw new BadRequest('This app does not use Expo.');
    return { tabName, tab, namedPage };
  }

  function appOpenPage({ args, nav }: { args: Record<string, unknown>; nav: ReturnType<typeof appOpenTab> }) {
    const selectsDesign = args.boardId !== undefined || args.screenId !== undefined;
    const page = args.page ?? nav.namedPage ?? (selectsDesign ? 'design' : 'workspace');
    if (page !== 'workspace' && page !== 'design' && page !== 'secrets') throw new BadRequest('Choose Workspace, Design, or Secrets.');
    if (nav.namedPage && nav.namedPage !== page) throw new BadRequest('The page and tab must match.');
    validateOpenSelection({ page, selectsDesign, file: args.file, tab: nav.tab });
    return page;
  }

  function validateOpenSelection({ page, selectsDesign, file, tab }: {
    page: string; selectsDesign: boolean; file: unknown; tab: ReturnType<typeof appOpenTab>['tab'];
  }) {
    const codePage = page === 'workspace' && (!tab || tab === 'Code');
    if (selectsDesign && page !== 'design' || file !== undefined && !codePage) {
      throw new BadRequest('Choose a selection that belongs to the destination page.');
    }
  }

  function designSelection({ boardId, screenId }: { boardId: string | undefined; screenId: string | undefined }) {
    return screenId ? { type: 'screen' as const, id: screenId } : boardId ? { type: 'board' as const, id: boardId } : undefined;
  }

  function designOpenIds(args: Record<string, unknown>) {
    const boardId = args.boardId === undefined ? undefined : designId(args.boardId, 'board');
    const screenId = args.screenId === undefined ? undefined : designId(args.screenId, 'screen');
    if (screenId && !boardId) throw new BadRequest('Provide the Design board ID for this screen.');
    return { boardId, screenId };
  }

  async function designDestination({ id, args, name, signal }: { id: string; args: Record<string, unknown>; name: string; signal: AbortSignal }) {
    const { boardId, screenId } = designOpenIds(args);
    const board = boardId ? await design.dispatch('design.board.open', id, { boardId }, signal) as OpenBoard : undefined;
    const screen = screenId ? board?.screens.find(screen => screen.id === screenId) : undefined;
    if (screenId && !screen) throw new BadRequest('Design screen not found on this board.');
    const destination: PageContext = { page: 'design', route: designPath(id, boardId, screenId), appId: id, boardId, screenId,
      selection: designSelection({ boardId, screenId }) };
    return { destination, item: screen?.title ?? board?.title ?? name };
  }

  async function workspaceDestination({ id, args, name, faces, nav, signal }: {
    id: string; args: Record<string, unknown>; name: string; faces: AppFaces; nav: ReturnType<typeof appOpenTab>; signal: AbortSignal;
  }) {
    const file = args.file === undefined ? undefined : string(args.file, 150);
    if (file !== undefined && !Object.hasOwn((await projects.readSource(id, signal)).files, file)) throw new BadRequest('File not found in this project.');
    const landingTab = nav.tab ?? (file ? 'Code' : undefined);
    // A Mobile app's Preview is its phone panel. Agent landings use the phone route, where the owner clicks Start.
    const phone = nav.tabName === 'phone' || landingTab === 'Preview' && appKind(faces) === 'mobile';
    const destination: PageContext = { page: 'workspace', route: phone ? workspacePhonePath(id) : workspaceLandingPath(id, landingTab, file),
      appId: id, tab: landingTab && workbenchTabId(landingTab), file, selection: file ? { type: 'file', id: file } : undefined };
    return { destination, item: file ?? name };
  }

  async function selectAppDestination({ app, args, signal }: { app: AppSummary; args: Record<string, unknown>; signal: AbortSignal }) {
    const { id, name } = app;
    const faces = summaryFaces(app);
    const nav = appOpenTab({ args, faces });
    const page = appOpenPage({ args, nav });
    if (page === 'design') return designDestination({ id, args, name, signal });
    if (page === 'workspace') return workspaceDestination({ id, args, name, faces, nav, signal });
    const destination: PageContext = { page, route: `${pagePaths.secrets}?app=${encodeURIComponent(id)}`, appId: id };
    return { destination, item: name };
  }

  async function openApp({ args, scope, signal }: { args: Record<string, unknown>; scope: AgentToolScope; signal: AbortSignal }) {
    const app = await apps.open(args, scope.workspace?.id);
    const { destination, item } = await selectAppDestination({ app, args, signal });
    signal.throwIfAborted();
    const legacy = Object.keys(args).length === 1 && args.id !== undefined;
    const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
    if (queued) scope.onLanding?.({ type: 'navigate', route: destination.route, ...(legacy ? {} : { actor: 'agent' }) });
    return legacy ? { app, route: destination.route } : { app, ...destination, item, queued };
  }

  return openApp;
}
