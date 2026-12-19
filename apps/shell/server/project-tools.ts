import { join } from 'node:path';
import { agentWriteBatchError, maxAgentBatchFiles } from './write-batch.ts';
import { createAppTests } from './app-tests.ts';
import { createManagedServer } from './local-server.ts';
import { inspectChat, type RecentRuns } from './chat-inspection.ts';
import { testPaths } from './app-test-layout.ts';
import { appTestWarning, maxSourcePathLength } from '../src/shared/contracts.ts';
import { planFeature } from './move-feature.ts';
import { storeReadiness, type bindStorePublishing } from './composition/slices/store-publishing.ts';
import { bindMemoryReadTool, type ReadMemorySnapshot, type ShellObservability } from './composition/observability.ts';
import type { PreviewViewLease } from '../composition/preview-contract.ts';
import { observabilityWorkspaceId } from './composition/observability-routes.ts';
import { delegatedFailure, incidentFilters, incidentTool } from './delegated-diagnostics.ts';
import { buildServerLogsRegistrations } from '@jini-ai/diagnostics/server-logs/tool-registrations';
import { type ExecutionSettings } from './composition/slices/execution.ts';
import { isSkillsTool, type SkillsManagementTools } from './composition/slices/skills.ts';
import { isPluginsTool, type bindPlugins } from './composition/slices/plugins.ts';
import { isAgentPluginTool, type bindAgentPlugins } from './composition/slices/agent-plugins.ts';
import { bindExpoBuild, type EasRunner } from './composition/slices/expo-build.ts';
import { bindShipping, isShippingTool, type ShippingTransport } from './composition/slices/shipping.ts';
import { appEntryRegistrations, type bindAppBackend } from './composition/slices/app-backend.ts';
import { type bindIntegrations } from './composition/slices/integrations.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { LocalAccessPolicy } from './local-access.ts';
import { randomBytes } from 'node:crypto';
import { bindExpoPreview, bindWorkspacePreview, buildCheck, ExpoSetupRequired, InvalidBoardCommand, phoneCaptureHtml, stopLivePhonePreview, type LinkedPreviewListeners } from './composition/slices/preview.ts';
import { bindAppDirectory, newPhoneStarter, workspaceScaffold } from './composition/slices/apps.ts';
import { bindSecrets } from './composition/slices/secrets.ts';
import { createAppearance } from './composition/slices/appearance.ts';
import { bindDesignTools, bindTrash, designCapabilities, type DesignTools, type DesignTurn } from './composition/slices/trash.ts';
import { dependencyPins, packageEditRefusal, packageRefusal, packageRequest, packageRequests, packageRegistry } from './dependencies.ts';
import { ToolInputError, ToolInputNormalizationError, type ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError } from '@jini-ai/core/contracts/capabilities';
import { DEFAULT_CONFIRMATION_TTL_MS, type ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';
import { appFaces, appKind, appPlatforms, hasReactWeb, summaryFaces, FacesManifestError, type AppFaces, sourceLayout, unverifiedUndoTitle, unverifiedUndoDescription, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../src/shared/contracts.ts';
import { designPath, type OpenBoard } from '../src/shared/design.ts';
import { appAdminPath, appAdminSection, appAdminSections, pagePaths, workbenchTab, workbenchTabId, workspaceLandingPath, workspacePhonePath, type PageContext } from '../src/shared/shell-pages.ts';
import { needsApproval } from '../src/shared/engine-policy.ts';
import type { PortPlan } from './port-plan.ts';
import { sameRepairRevision, type PreviewRepairTurn } from './preview-repair.ts';
import { checkAppCode } from './app-code-checks.ts';
import { maxPreviewErrorLength, redactPreviewMessage } from '../src/shared/preview-errors.mjs';
import { createProjects, isSourcePath, maxSourceBytes } from './projects.ts';
import { phoneLogsResult, phoneRuntimeErrors } from './phone-logs.ts';
import { createAndroidPhone } from './android-phone.ts';
import type { AndroidPhoneRun } from './android-driver.ts';
import { offlineTodoFiles, phoneSwitch } from './starter.ts';
import { whileToolRuns } from './turn-limit.ts';
import { reviewTool } from './tool-approval.ts';

import { availableIn, BadRequest, catalogEntry, domainCatalogEntry, effects, engineToolCatalog, fileEntries, filesInput, isDesignTool,
  isLocalModelSelection, maxDeleteFiles, normalizeWriteBatch, object, openablePages, string, toolIds, type ProjectTool } from './project-tool-catalog.ts';

export { BadRequest, engineToolCatalog, isLocalModelSelection, object, serverLogsToolId, string } from './project-tool-catalog.ts';

export type WorkspaceScope = { id: string; snapshot: WorkspaceSource; updated?: WorkspaceSource; turnId?: string; renamedApp?: AppSummary };
type Confirmation = Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure'> & {
  binding?: Readonly<Record<string, string | number>>; toolSignal?: AbortSignal };
const repairTools = new Set(['workspace.preview_status', 'workspace.read', 'workspace.write_files']);
type PackageConfirmation = (offer: {
  title: string; description: string; registry: string; packages: { name: string; version?: string }[];
}, toolSignal: AbortSignal) => Promise<{ decision: 'approve' | 'deny' | 'message'; selections: string[]; freeText?: string }>;
export type AgentToolScope = { retryReads?: Map<string, string>; previewRepair?: PreviewRepairTurn; ainsep?: ReturnType<typeof import('./ainsep-tools.ts').ainsepRun>; workspace?: WorkspaceScope; onCreated?: (appId: string) => void; designTurn?: DesignTurn; onConfirmPackages?: PackageConfirmation; onConfirm?: (card: Confirmation) => Promise<'confirm' | 'deny'>; cwd?: string; resumeSessionId?: string | null; onToolActivity?: () => void; onAppLink?: (route: string, label: string) => void; onLanding?: (event: Extract<WindowEvent, { type: 'navigate' | 'history' }>) => void; onTerminal?: (event: Extract<WindowEvent, { type: 'terminal' }>) => void; onLocalAccessChanged?: (mode: 'open' | 'locked') => void; onExecutionSettingsChanged?: () => void; windowId?: string; pageContext?: PageContext | null; userMessage?: string; replyLength?: 'short' | 'detailed'; preferSubagents?: boolean; folders?: string[]; appEntries?: boolean; ownerEntries?: ReturnType<ReturnType<typeof bindAppBackend>['ownerEntries']> };

/** Honor direct stay-put instructions even if the model still calls apps.open. */
function asksToStay(message: string) {
  const request = message.replace(/[’‘]/g, "'").replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`/g, ' ');
  return /\b(?:do not|don't|never|without)\s+(?:navigate(?: away)?|switch(?:ing)? (?:tabs|pages|views|windows)|(?:leave|change) (?:this|the current) (?:tab|page|view|screen|window)|move me)\b/i.test(request)
    || /(?<!do not )(?<!don't )(?<!never )\b(?:stay|remain)\s+(?:right\s+)?(?:here|(?:on|in)\s+(?:(?:this|the current|my current)\s+(?:tab|page|view|screen|window)|Code|Diff|Preview|Design|Board))\b/i.test(request)
    || /\b(?:keep me here|keep (?:this|the current) (?:tab|page|view|screen|window) (?:open|selected))\b/i.test(request);
}

function openShellPage({ args, scope, queued }: { args: Record<string, unknown>; scope: AgentToolScope; queued: boolean }) {
  const page = args.page as typeof openablePages[number];
  if (args.tab !== undefined && page !== 'settings') throw new BadRequest('The AI agent tab belongs to Settings.');
  const route = pagePaths[page] + (args.tab === 'agents' ? '?tab=agents' : '');
  if (queued) scope.onLanding?.({ type: 'navigate', route, actor: 'agent' });
  return { route, page, queued };
}

function runShellNavigation({ tool, args, scope }: {
  tool: 'shell.open_page' | 'shell.back' | 'shell.forward'; args: Record<string, unknown>; scope: AgentToolScope;
}) {
  const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
  if (tool === 'shell.open_page') return openShellPage({ args, scope, queued });
  const direction = tool === 'shell.back' ? 'back' : 'forward';
  if (queued) scope.onLanding?.({ type: 'history', direction, actor: 'agent' });
  return { direction, queued };
}

// A fresh revision alone cannot tell whether the model is replaying a stale batch.
function checkRetryReads(reads: Map<string, string> | undefined, files: Files, paths: string[]) {
  if (!reads) return;
  for (const path of paths) {
    if (Object.hasOwn(files, path) && reads.get(path) !== files[path]) {
      throw new ToolInputError({ message: `Read ${path} with workspace.read before replacing or deleting it. Preserve later edits.` });
    }
  }
}

/** Validate the whole batch before the project can build or save any file. */
function sourceFiles(files: unknown[], editorSave = false): Files {
  if (!files.length) throw new BadRequest('Provide a non-empty batch of project files.');
  // Only the editor constructs a single entry itself and uses the per-file byte limit below.
  const oversized = editorSave ? undefined : agentWriteBatchError(files);
  if (oversized) throw new BadRequest(oversized);
  const paths = new Set<string>();
  return Object.fromEntries(files.map((entry) => {
    const { path, content, ...extra } = object(entry);
    if (Object.keys(extra).length || typeof path !== 'string') throw new BadRequest('Each file must have a string path and content.');
    if (!isSourcePath(path)) throw new BadRequest(`Unsupported source path: ${path}`);
    if (paths.has(path)) throw new BadRequest(`Send each path only once: ${path}`);
    paths.add(path);
    if (typeof content !== 'string' || Buffer.byteLength(content) > maxSourceBytes) {
      throw new BadRequest(`Each source file can contain up to ${maxSourceBytes} bytes.`);
    }
    return [path, content];
  }));
}

function revision(value: unknown) {
  const { generation, revisionId } = object(value);
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) throw new BadRequest('Invalid revision.');
  return { generation, revisionId: string(revisionId, 100) };
}

function platform(value: unknown): AppPlatform | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && Object.hasOwn(appPlatforms, value)) return value as AppPlatform;
  throw new BadRequest('Choose React, Vue, React Native (Expo), or Web + Expo.');
}

/** The same project action entry point handles the shell and the scoped CLI tool server. */
export function createProjectTools(dataDir: string, shellOrigin: string, onChanged: (id: string) => void, portPlan: PortPlan,
  linkedPreview: LinkedPreviewListeners | undefined, previewObservation: (id: string, windowId?: string, limit?: number) => PreviewObservation,
  plugins: Awaited<ReturnType<typeof bindPlugins>>, agentPlugins: Awaited<ReturnType<typeof bindAgentPlugins>>, observability: ShellObservability,
  execution: ExecutionSettings, skillsTools: SkillsManagementTools, appBackend: ReturnType<typeof bindAppBackend>,
  integrations: ReturnType<typeof bindIntegrations> | undefined, ownerId: string, access: LocalAccessPolicy, structureFor: (platform: string) => Promise<string>, shippingTransport?: ShippingTransport,
  readMemorySnapshot?: ReadMemorySnapshot, fixtureStatus?: ReturnType<typeof bindStorePublishing>['registration'], easRunner?: EasRunner,
  localServerLanAddress?: () => string | undefined, androidPhoneRun?: AndroidPhoneRun, recentRuns?: RecentRuns) {
  const managedServer = createManagedServer(portPlan, localServerLanAddress);
  managedServer.onOriginChange(onChanged);
  const expo = bindExpoPreview(dataDir, shellOrigin, portPlan, linkedPreview, managedServer.origin);
  const androidPhone = createAndroidPhone(expo.phone.androidShare, androidPhoneRun);
  const apps = bindAppDirectory(dataDir, message => { throw new BadRequest(message); });
  const projects = createProjects({ ...apps, scaffold: workspaceScaffold },
    host => ({ ...bindWorkspacePreview(apps.location, expo, host), syncPhone: expo.phone.sync }), onChanged, observability.reporter);
  const openPreviewView = (id: string): PreviewViewLease => expo.openView(id, projects.isLiveReact);
  const undoOffers = new Map<string, { id: string; turnId: string; paths: string[]; expiresAt: number }>();
  const design: DesignTools = bindDesignTools(dataDir);
  const { designId } = design;
  const secrets = bindSecrets(dataDir, apps.list);
  const shipping = bindShipping({ projects: { location: apps.location, summary: apps.summary, readShippingSource: projects.readShippingSource }, appBackend, origin: shellOrigin, ownerId, secrets, transport: shippingTransport });
  const expoBuild = bindExpoBuild({ dataDir, secrets, run: easRunner });
  const appTests = createAppTests({ readSource: projects.readSource, summary: apps.summary, root: apps.root });
  const appearance = createAppearance(dataDir);
  const trash = bindTrash(dataDir, { listApps: apps.list, readApp: apps.summary, design, clearProjectSecrets: secrets.clearProject,
    withAppRemoval: (target, move) => projects.withAppRemoval(target, async () => {
      await managedServer.remove(target.id);
      await appBackend.release(target.id);
      return move();
    }),
  });
  const registry = process.env.JENZI_NPM_REGISTRY;

  function offerUndo(id: string, turnId: string, paths: string[]) {
    const now = Date.now();
    for (const [token, offer] of undoOffers) if (offer.expiresAt <= now) undoOffers.delete(token);
    const token = randomBytes(32).toString('base64url');
    undoOffers.set(token, { id, turnId, paths, expiresAt: now + DEFAULT_CONFIRMATION_TTL_MS });
    return token;
  }

  function takeUndoOffer(token: string, id: string, turnId: string) {
    const offer = undoOffers.get(token);
    if (offer && offer.id === id && offer.turnId === turnId) {
      // Claim the answer before any async work, including the file conflict check.
      undoOffers.delete(token);
      if (offer.expiresAt > Date.now()) return offer;
    }
    throw new ToolInputError({ message: 'This Undo confirmation is no longer active. It was cancelled, already answered, or expired. Review the changes again.' });
  }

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
    const file = args.file === undefined ? undefined : string(args.file, maxSourcePathLength);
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
    if (scope.windowId && scope.onAppLink && !asksToStay(scope.userMessage ?? '')) {
      const view = destination.page === 'workspace'
        ? destination.route.includes('&phone=1') ? 'Phone' : destination.tab ?? 'Workspace'
        : destination.page;
      scope.onAppLink(destination.route, app.name + ' · ' + view[0].toUpperCase() + view.slice(1));
    }
    // queued refers to automatic navigation. A link cannot change the caller's page.
    return legacy ? { app, route: destination.route } : { app, ...destination, item, queued: false };
  }

  async function save(input: Record<string, unknown>, signal: AbortSignal, editorSave = false, turnId?: string) {
    const id = string(input.id, 36);
    const patch = editorSave ? sourceFiles([{ path: input.path, content: input.content }], true)
      : sourceFiles(fileEntries(input.files));
    const workspace = await projects.update({
      id, expectedRevision: revision(input.revision), patch,
      requestedPlatform: editorSave ? undefined : platform(input.platform), signal, editorSave, turnId,
    });
    if (editorSave && workspace.changes.length) onChanged(id);
    return workspace;
  }

  async function applyStarter(id: string, signal: AbortSignal, turnId?: string) {
    const current = await projects.readSource(id, signal);
    if (current.platform !== 'react') throw new BadRequest('The offline todo starter requires a React project.');
    if (Object.keys(current.files).length) throw new BadRequest('The offline starter requires an empty project.');
    return save({ id, revision: current.revision, files: offlineTodoFiles() }, signal, false, turnId);
  }

  function createApp(input: Record<string, unknown>, phoneStarter = false) {
    const name = string(input.name, 80).trim();
    if (!name) throw new BadRequest('Enter an app name.');
    const target = platform(input.platform) ?? 'react';
    return apps.create(name, target, target === 'expo' && phoneStarter ? newPhoneStarter() : undefined);
  }

  /** Bind the shot to trusted workspace state, never a model-provided URL, revision or window. */
  async function captureDesignPreview(id: string, input: Record<string, unknown>, signal: AbortSignal, scope?: AgentToolScope) {
    if (scope && !scope.windowId) throw new BadRequest('Use the chat in this app’s Jenzi window to capture Preview.');
    if (input.face !== undefined && input.face !== 'web' && input.face !== 'phone') throw new BadRequest('Choose web or phone.');
    const screen = input.screen === undefined ? undefined : string(input.screen, 64);
    if (screen !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(screen)) throw new BadRequest('Use an app screen ID, never a URL.');
    const source = await projects.readSource(id, signal);
    if (scope?.workspace && !sameRepairRevision(source.revision, scope.workspace.snapshot.revision)) {
      throw new BadRequest('The source changed. Use workspace.read before capturing it.');
    }
    const phone = input.face === 'phone';
    if (!appFaces(source.platform, source.files)[phone ? 'mobile' : 'web']) throw new BadRequest('This app has no such face.');
    if (!phone && asksToStay(scope?.userMessage ?? '') && scope?.pageContext?.tab !== 'preview') {
      throw new BadRequest('Capture requires opening Preview. The owner asked to stay on this page.');
    }
    const phoneHtml = phone ? await phoneCaptureHtml(expo, source.files, screen) : undefined;
    signal.throwIfAborted();
    return design.dispatch('design.preview.capture', id, input, signal, scope?.designTurn, {
      windowId: scope?.windowId, revision: source.revision.revisionId, phoneHtml, screen,
      current: async () => sameRepairRevision((await projects.readSource(id, signal)).revision, source.revision),
    });
  }

  function dispatch<K extends keyof Operations>(tool: K, input: Operations[K]['input'], signal: AbortSignal): Promise<Operations[K]['output']>;
  function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (isShippingTool(tool)) return shipping.dispatch(tool, input, signal);
    if (isPluginsTool(tool)) return plugins.dispatch(tool, input);
    if (isAgentPluginTool(tool)) return agentPlugins.dispatch(tool, input);
    if (tool === 'design.preview.capture') return captureDesignPreview(designId(input.id, 'app'), input, signal);
    if (typeof tool === 'string' && tool.startsWith('design.')) return design.dispatch(tool, designId(input.id, 'app'), input, signal);
    switch (tool) {
      case 'observability.status': return observability.status();
      case 'apps.list': return apps.list();
      case 'apps.delete': return trash.moveApp(input.id, 'owner', signal);
      case 'appearance.get': return appearance.get();
      case 'appearance.set': return appearance.set(input, signal);
      case 'appearance.migrate_mode': return appearance.migrateMode(input, signal);
      case 'appearance.import': return appearance.importTheme(input, signal);
      case 'appearance.remove': return appearance.remove(input, signal);
      case 'appearance.fonts': return appearance.fonts(input);
      case 'appearance.export': return appearance.exportActive();
      case 'secrets.list': return secrets.list();
      case 'secrets.save': return secrets.save(input, signal);
      case 'secrets.delete': return secrets.remove(input.id, signal);
      case 'trash.list': return trash.list(input.cursor, signal);
      case 'trash.restore': return trash.restore(input.items, signal);
      case 'trash.purge': return trash.purge(input.ids, signal);
      case 'apps.add_face': {
        const app = await apps.find(input.id);
        if (input.face !== 'mobile' && input.face !== 'web') throw new BadRequest('Choose web or mobile.');
        return projects.changeFace(app.id, input.face, signal);
      }
      case 'apps.remove_added_face': {
        const app = await apps.find(input.id);
        return projects.changeFace(app.id, 'undo', signal, revision(input.revision));
      }
      case 'apps.create': return createApp(input, input.phoneStarter === true);
      case 'apps.rename': {
        const name = string(input.name, 80).trim();
        if (!name) throw new BadRequest('Enter an app name.');
        return apps.rename(string(input.id, 36), name, signal);
      }
      case 'workspace.read': return projects.readWorkspace(string(input.id, 36), signal);
      case 'workspace.turns': return projects.listTurns(string(input.id, 36));
      case 'workspace.undo_turn': {
        const id = string(input.id, 36), turnId = designId(input.turnId, 'turn');
        const token = input.confirmationToken === undefined ? undefined : string(input.confirmationToken, 128);
        if (input.decision !== undefined && (input.decision !== 'cancel' || token === undefined)) {
          throw new BadRequest('Cancel requires the Undo confirmation token.');
        }
        const offer = token === undefined ? undefined : takeUndoOffer(token, id, turnId);
        if (input.decision === 'cancel') return { conflicts: [], needsDelete: [] };
        const result = await projects.undoTurn(id, turnId, signal, undefined, offer ? paths => {
          if (paths.length !== offer.paths.length || paths.some((path, i) => path !== offer.paths[i])) {
            throw new ToolInputError({ message: 'The files in this Undo confirmation have changed. Review the changes again.' });
          }
          return true;
        } : undefined);
        if (!result.confirmationRequired) return result;
        return { ...result, confirmationToken: offerUndo(id, turnId, result.confirmationRequired) };
      }
      case 'workspace.read_source': return projects.readSource(string(input.id, 36), signal);
      case 'workspace.check_code': {
        const id = string(input.id, 36);
        const source = await projects.readSource(id, signal);
        if (input.revision !== undefined && !sameRepairRevision(source.revision, revision(input.revision))) {
          throw new BadRequest('The project changed. Reload the current revision before checking code.');
        }
        return checkAppCode({ id, source, signal, read: projects.readSource });
      }
      case 'workspace.add_code_checks': {
        const id = string(input.id, 36);
        const output = await projects.update({ id, expectedRevision: revision(input.revision), addChecks: true, signal });
        onChanged(id);
        return output;
      }
      case 'expo.dev_build': {
        const id = string(input.id, 36);
        // Only an admitted, same-origin shell action can acknowledge a missing
        // Expo receipt. The delegated handler always starts without acknowledgement.
        const acknowledged = input.acknowledged === undefined ? undefined : string(input.acknowledged, 36);
        return expoBuild.start({ id, files: (await projects.readSource(id, signal)).files, signal, acknowledged,
          packages: await dependencyPins(join(apps.location(id), 'deps')) });
      }
      case 'expo.dev_build_status': return expoBuild.status({ id: string(input.id, 36), signal });
      case 'expo.dev_build_usage': {
        const id = string(input.id, 36);
        return { ...await expoBuild.review(id), hasTests: testPaths((await projects.readSource(id, signal)).files).length > 0 };
      }
      case 'workspace.backend_admin': {
        const app = await apps.find(input.id);
        const section = input.section === undefined ? 'people' : appAdminSection(input.section);
        if (!section || !hasReactWeb(app)) throw new BadRequest('Choose a React app Admin section.');
        const entry = input.entry === undefined ? undefined : string(input.entry, 200);
        if (entry !== undefined && (section !== 'content' || !/^[\w-]*$/.test(entry))) throw new BadRequest('Choose a record slug in Content.');
        const status = await appBackend.status(app.id);
        signal.throwIfAborted();
        if (status.state === 'disabled') throw new BadRequest('Enable local data before opening App Admin.');
        return { href: appAdminPath(app.id, section, true, entry) };
      }
      case 'workspace.backend_status':
      case 'workspace.backend_enable':
      case 'workspace.backend_stop': {
        const app = await apps.find(input.id);
        signal.throwIfAborted();
        if (tool === 'workspace.backend_stop') return appBackend.stop(app.id);
        if (tool === 'workspace.backend_status') return appBackend.status(app.id, true);
        if (!hasReactWeb(app)) throw new BadRequest('Local app data is available only for React web apps.');
        return appBackend.enable(app.id);
      }
      case 'workspace.board': {
        const app = await apps.find(input.id);
        if (app.platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
        return expo.linked.board(app.id);
      }
      case 'workspace.preview': {
        const id = string(input.id, 36);
        const preview = await projects.readPreview(id, { signal });
        const phone = projects.lastPhone(id);
        // A listener is a live capability. Never persist its URL in a build artifact.
        const serverOrigin = managedServer.origin(id);
        return { ...preview, ...(phone && { lastGoodPhoneRevision: phone.revision }), ...(serverOrigin && { serverOrigin }) };
      }
      case 'workspace.save_file': return save(input, signal, true);
      case 'workspace.run_tests': {
        const id = string(input.id, 36);
        const windowId = string(input.windowId, 36);
        if (input.token === undefined) return appTests.review(id, signal, windowId);
        const token = string(input.token, 36);
        if (input.cancel === true) return appTests.cancel(id, token, windowId);
        return appTests.execute(id, token, signal, windowId);
      }
      case 'workspace.build':
      case 'workspace.refresh_preview': {
        const id = string(input.id, 36);
        const view = await projects.readPreview(id, { force: true, signal });
        signal.throwIfAborted();
        if (view.error) {
          onChanged(id);
          throw new ToolInputError({ message: view.error });
        }
        return view;
      }
      case 'workspace.write_files': return save(input, signal);
      case 'workspace.offline_todo': return applyStarter(string(input.id, 36), signal);
      default: throw new BadRequest('Unknown tool.');
    }
  }

  const creating = new WeakSet<AgentToolScope>();
  /** Extract from the bound snapshot. Recheck after staging so edits during compilation cannot publish a stale copy. */
  async function extractFeature(input: Record<string, unknown>, workspace: WorkspaceScope, scope: AgentToolScope, signal: AbortSignal) {
    const name = string(input.name, 80).trim();
    if (!name) throw new BadRequest('Enter a new app name.');
    const expected = revision(input.revision);
    const { id, snapshot } = workspace;
    if (input.id !== id || !sameRepairRevision(expected, snapshot.revision)) {
      throw new BadRequest('Use the open source app and its current revision from workspace.read with includeRevision:true.');
    }
    if (creating.has(scope)) throw new BadRequest('This turn already started creating an app. Check the app list before retrying.');
    creating.add(scope);
    try {
      const files = await planFeature(snapshot.files, input.files);
      const faces = appFaces('react', files);
      const phone = faces.mobile ? await structureFor('mobile-ui') : '';
      const app = await apps.create(name, 'react', async (newId, root) => {
        await projects.initializeFeature(newId, root, files, signal);
        const current = await projects.readSource(id, signal);
        signal.throwIfAborted();
        if (!sameRepairRevision(current.revision, expected)) throw new BadRequest('Source changed. Re-read the feature before extracting it.');
      });
      return { id: app.id, name, faces, sourceUnchanged: true,
        guidance: ['The original app is unchanged and still bound to this chat. Continue in the new app’s chat. Check Phone preview separately.', phone].filter(Boolean).join(' ') };
    } catch (error) {
      creating.delete(scope);
      throw error;
    }
  }

  async function createForTurn(input: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    if (scope.retryReads) throw new BadRequest('Retry cannot create another app. Ask the owner to open the saved app.');
    if (creating.has(scope)) throw new BadRequest('This turn already started creating an app. Check the app list before retrying.');
    creating.add(scope);
    const app = await createApp(input).catch(error => { creating.delete(scope); throw error; });
    scope.onCreated?.(app.id);
    // Keep the latch once saved, even if binding fails. Never retry the creation.
    try {
      const snapshot = await projects.readSource(app.id, signal);
      const root = await apps.root(app.id);
      signal.throwIfAborted();
      const { turnId } = projects.beginTurn(app.id, snapshot, root);
      scope.workspace = { id: app.id, snapshot, turnId };
    } catch {
      throw new ToolInputError({ message: 'App saved (' + app.id + '). Use apps.open and continue in its app chat. Do not create it again.' });
    }
    const starter = {
      react: 'Empty React app. Write web/src/App.jsx or web/src/main.jsx and put shared logic in core/.',
      expo: 'Empty Expo app. Write mobile/src/App.tsx and core/hooks.ts together. For example, import Host and Switch from @expo/ui, bind [quiet, setQuiet] with useState(false) and put this inside Host: ' + phoneSwitch,
      linked: 'Both starts with a task list. Read and replace the sample views in web/src/App.tsx and mobile/src/App.tsx and their shared rules in core/. Preserve pinned manifests and entry points.',
      vue: 'Use the existing Vue layout under src/.',
    };
    return { ...app, guidance: ['Use workspace.read now.', starter[app.platform], await structureFor(app.platform),
      'Use workspace.write_files and workspace.build in this turn. Finish with apps.open on Preview.',
      app.platform === 'expo' || app.platform === 'linked' ? 'The owner starts Phone preview to check both bundles before scanning the QR.' : '',
    ].filter(Boolean).join(' ') };
  }

  function checked(id: string, source: WorkspaceSource) {
    const revision = source.revision.revisionId;
    const kind = appKind(appFaces(source.platform, source.files));
    const build = projects.lastBuild(id);
    const files = Object.keys(source.files).length;
    if (files && kind !== 'mobile' && (!build?.ok || build.revision !== revision)) {
      return { revision, built: false, checked: 'Saved. Web compilation is pending. Check Preview for required setup or build errors.' };
    }
    return { revision, ...buildCheck(kind, files) };
  }

  async function canDeleteSecret(id: unknown, scope: AgentToolScope) {
    const row = await secrets.findForRemoval(id);
    return Boolean(row && (!row.appId || row.appId === scope.workspace?.id));
  }

  async function requestPackages(args: Record<string, unknown>, scope: AgentToolScope, workspace: WorkspaceScope, signal: AbortSignal) {
    const { id, snapshot } = workspace;
    const { windowId, onConfirmPackages } = scope;
    if (!windowId || !onConfirmPackages) throw new BadRequest('Package approval is unavailable without an active app chat. Open the app chat and try again.');
    const requested = packageRequests(args);
    const reviewedRegistry = packageRegistry(registry);
    const answer = await onConfirmPackages({
      title: 'Add packages to this app?',
      description: 'Select packages to add. npm may download dependencies with installation scripts disabled. Jenzi updates editable package manifests. Expo Go modules use the shared SDK version.',
      registry: reviewedRegistry, packages: requested.map(request => ({ ...request })),
    }, signal);
    signal.throwIfAborted();
    if (scope.windowId !== windowId || scope.workspace !== workspace) throw new BadRequest('Package approval belongs to another workspace.');
    if (answer.decision === 'message' && answer.freeText && !answer.selections.length) return { packages: [], freeText: answer.freeText };
    if (answer.decision === 'deny') throw new BadRequest('Package approval denied.');
    if (answer.decision !== 'approve' || answer.freeText !== undefined || !Array.isArray(answer.selections) || !answer.selections.length) {
      throw new BadRequest('Invalid package approval selection.');
    }
    // Only the original specs can reach npm. The card supplies names, never versions or a registry.
    const selected = new Set(answer.selections);
    const approved = requested.filter(({ name }) => selected.has(name));
    if (approved.length !== answer.selections.length) throw new BadRequest('Invalid package approval selection.');
    const { pins, saved } = await projects.editPackages(id, { action: 'add', requests: approved }, reviewedRegistry, signal, snapshot.revision);
    if (saved) workspace.snapshot = workspace.updated = saved;
    return Object.hasOwn(args, 'packages') ? { packages: pins } : pins[0];
  }

  // Use the same session and redacted device snapshots as the panel. No URL or device address comes from the agent.
  function phoneSnapshot(id: string) {
    const sessionId = expo.phone.sessionId(id);
    const runtime = sessionId && expo.phone.runtime(id, sessionId);
    if (sessionId && runtime) return { sessionId, devices: runtime.snapshot().devices };
  }

  async function callFromAgent(tool: ProjectTool, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    signal.throwIfAborted();
    const workspace = scope.workspace;
    if ((scope.previewRepair && !repairTools.has(tool)) || !availableIn(tool, Boolean(workspace))) throw new BadRequest('Tool unavailable in this chat.');
    const input = (tool === 'workspace.write_files' || tool === 'apps.add_face') && args.files !== undefined
      ? { ...args, files: fileEntries(args.files) } : args;
    const error = findCapabilityInputError({ capability: catalogEntry(tool).capability, input });
    if (error) throw new BadRequest(error);
    if (isPluginsTool(tool) || isAgentPluginTool(tool)) return dispatch(tool, input, signal);
    if (tool === 'settings.local_access.get') return access.get();
    if (tool === 'settings.local_access.set') {
      const result = await access.set(input.mode, signal, scope.onConfirm);
      scope.onLocalAccessChanged?.(result.mode);
      if (result.mode === 'locked' && scope.windowId) {
        scope.onLanding?.({ type: 'navigate', route: pagePaths.settings + '?tab=agents', actor: 'agent' });
      }
      return result;
    }
    if (tool === 'observability.status') return observability.status();
    if (tool === 'apps.inspect' || tool === 'chat.run_history') {
      return inspectChat({ apps, readWorkspace: projects.readWorkspace, recentRuns }, tool, args, () => scope.workspace?.id, signal);
    }
    if (tool === 'apps.create') return createForTurn(input, scope, signal);
    if (tool === 'apps.open') return openApp({ args, scope, signal });
    if (tool === 'shell.page_context') return scope.pageContext ?? null;
    if (tool === 'shell.open_page' || tool === 'shell.back' || tool === 'shell.forward') return runShellNavigation({ tool, args, scope });
    if (tool === 'apps.delete' || tool === 'apps.trash') {
      if (workspace && args.id !== workspace.id) throw new BadRequest('Only the current app can be moved to Trash from this chat.');
      return trash.moveApp(args.id, 'agent', signal);
    }
    if (tool === 'appearance.get') {
      const { imported: _css, ...look } = await appearance.get();
      return look;
    }
    if (tool === 'appearance.set' || tool === 'appearance.import') {
      const { imported: _css, ...look } = await (tool === 'appearance.set' ? appearance.set(args, signal) : appearance.importTheme(args, signal));
      return look;
    }
    if (tool === 'appearance.export') return appearance.exportActive();
    if (tool === 'secrets.list') return (await secrets.list()).filter(({ appId }) => !appId || appId === workspace?.id);
    if (tool === 'secrets.delete' && !await canDeleteSecret(args.id, scope)) throw new BadRequest('Secret not found.');
    if (tool === 'secrets.delete' || tool === 'trash.list' || tool === 'trash.restore' || tool === 'trash.purge')
      return dispatch(tool, args, signal);
    if (!workspace) return dispatch(tool, args, signal);
    if (tool === 'shipping.connect') {
      const result = await shipping.dispatch('shipping.connect', { id: workspace.id }, signal);
      if (!result || !('href' in result) || typeof result.href !== 'string') throw new BadRequest('Publishing setup is unavailable.');
      const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
      if (queued) scope.onLanding?.({ type: 'navigate', route: result.href, actor: 'agent' });
      return { ...result, queued };
    }
    if (isShippingTool(tool)) return shipping.dispatch(tool, { ...args, id: workspace.id }, signal, scope);
    if (tool === 'workspace.backend_admin') {
      const section = appAdminSection(args.section) ?? 'people';
      const result = await dispatch(tool, { id: workspace.id, section, entry: args.entry === undefined ? undefined : string(args.entry, 200) }, signal);
      const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
      if (queued) scope.onLanding?.({ type: 'navigate', route: result.href, actor: 'agent' });
      return { ...result, queued };
    }
    if (tool === 'workspace.backend_status' || tool === 'workspace.backend_enable' || tool === 'workspace.backend_stop') {
      return dispatch(tool, { id: workspace.id }, signal);
    }
    if (tool === 'workspace.board') {
      if ((await apps.find(workspace.id)).platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
      try { return expo.linked.board(workspace.id, args.command); }
      catch (error) {
        if (error instanceof InvalidBoardCommand) throw new BadRequest(error.message);
        throw error;
      }
    }
    if (tool === 'workspace.web_logs') {
      const limit = args.limit === undefined ? 20 : args.limit;
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new BadRequest('Use a web log limit from 1 to 50.');
      }
      if (!scope.windowId) return { observed: false, shownRevision: null, logs: [] };
      const { observed, shownRevision, logs } = previewObservation(workspace.id, scope.windowId, limit);
      return { observed, shownRevision, logs: logs ?? [] };
    }
    if (tool === 'workspace.preview_status') {
      const id = workspace.id;
      const mobileRepair = scope.previewRepair?.diagnostic.kind === 'bundle';
      let lastBuild = projects.lastBuild(id, mobileRepair ? 'mobile' : 'web');
      if (scope.previewRepair && lastBuild?.error) lastBuild = { ...lastBuild, error: redactPreviewMessage(lastBuild.error, maxPreviewErrorLength) };
      const faces = appFaces(workspace.snapshot.platform, workspace.snapshot.files);
      const phone = faces.mobile && !scope.previewRepair
        ? { lastBuild: projects.lastBuild(id, 'mobile'), lastGood: projects.lastPhone(id)?.revision,
          runtimeErrors: phoneRuntimeErrors(phoneSnapshot(id)) } : undefined;
      const status: PreviewStatus = { lastBuild: faces.web || mobileRepair ? lastBuild : phone?.lastBuild ?? null,
        ...(phone && { phone }), ...previewObservation(id, scope.windowId) };
      return scope.previewRepair ? { ...status, repairDiagnostic: scope.previewRepair.diagnostic } : status;
    }
    if (tool === 'workspace.phone_logs') {
      if (!appFaces(workspace.snapshot.platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
      return phoneLogsResult(expo.phone.logs(workspace.id), expo.phone.status(workspace.id), phoneSnapshot(workspace.id));
    }
    if (tool === 'workspace.phone_control') return controlPhone(scope, workspace, args, signal);
    if (tool === 'workspace.android_phone') {
      const windowId = phoneWindow(scope, workspace.id);
      const result = await androidPhone(workspace.id, args, signal, 'assistant');
      signal.throwIfAborted();
      if (phoneWindow(scope, workspace.id) !== windowId) throw new BadRequest('The Android preview changed.');
      return result.screenshot
        ? { content: [{ type: 'image', mimeType: 'image/png', data: result.screenshot }] }
        : result;
    }
    if (tool === 'workspace.phone_qr') {
      const { id, snapshot: { platform } } = workspace;
      if (!appFaces(platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
      const busy = await phoneConflict(id);
      if (busy && args.action !== 'show') {
        const installed = await (platform === 'linked' ? expo.linked.installed() : expo.installed());
        return { status: 'busy', holder: busy.name, message: busy.message, ...(!installed && { prerequisite: 'sdk-required' }) };
      }
      if (args.action === 'stop') {
        await expo.phone.stop(id);
        return { status: 'stopped' };
      }
      const installed = await (platform === 'linked' ? expo.linked.installed() : expo.installed());
      signal.throwIfAborted();
      const status: PhonePreviewStatus = installed ? expo.phone.status(id) : 'sdk-required';
      if (args.action === 'start' || args.action === 'restart') {
        if (!installed || (args.action === 'start' && status !== 'stopped')) return { status };
        try { return await requestPhoneShare(scope, workspace, args.action, signal); }
        catch (error) {
          const conflict = await phoneConflict(id);
          if (!conflict || signal.aborted) throw error;
          return { status: 'busy', holder: conflict.name, message: conflict.message };
        }
      }
      if (args.action === 'status') {
        await expo.phone.settled(id);
        const revision = expo.phone.checkedRevision(id);
        if (!revision) return { status };
        const current = (await projects.readSource(id, signal)).revision.revisionId;
        return { status, revision, stale: revision !== current || expo.phone.restartRequired(id) };
      }
      return { status: status === 'stopped' ? 'pending' : status, route: workspacePhonePath(id) };
    }
    if (tool === 'design.preview.capture') return captureDesignPreview(workspace.id, input, signal, scope);
    if (tool === 'design.screen.read') return design.readForAgent(workspace.id, args, signal);
    if (typeof tool === 'string' && isDesignTool(tool)) return design.dispatch(tool, workspace.id, args, signal, scope.designTurn);
    const scopedInput = { ...input, id: workspace.id, revision: workspace.snapshot.revision };
    if (tool === 'workspace.check_code') {
      return dispatch(tool, { id: workspace.id, revision: workspace.snapshot.revision }, signal);
    }
    if (tool === 'workspace.rename_app') {
      const app = await dispatch('apps.rename', { id: workspace.id, name: string(args.name, 80) }, signal);
      workspace.renamedApp = app;
      return app;
    }
    if (tool === 'workspace.read') {
      const output = await projects.readSource(workspace.id, signal);
      if (typeof args.path === 'string') {
        const path = args.path;
        if (!Object.hasOwn(output.files, path)) throw new BadRequest('File not found in this project.');
        scope.retryReads?.set(path, output.files[path]);
        return { path, content: output.files[path] };
      }
      workspace.snapshot = output;
      return { platform: output.platform, files: Object.keys(output.files),
        ...(args.includeRevision === true && { id: workspace.id, revision: output.revision }) };
    }
    if (tool === 'workspace.local_server') return managedServer.manage(workspace.id, args, scope, projects.readSource, signal);
    if (tool === 'workspace.terminal') {
      if (!scope.windowId || scope.pageContext?.page !== 'workspace' || scope.pageContext.appId !== workspace.id || !scope.onTerminal) {
        throw new BadRequest('Open the app Workbench in this window first.');
      }
      const action = args.action as Extract<WindowEvent, { type: 'terminal' }>['action'];
      scope.onTerminal({ type: 'terminal', action, appId: workspace.id });
      return { requested: true, action };
    }
    if (tool === 'workspace.turns') {
      return (await projects.listTurns(workspace.id)).map(({ changes, ...turn }) => ({
        ...turn, changes: changes.map(({ path, interleaved, unverified }) => ({ path, interleaved, unverified })),
      }));
    }
    if (tool === 'workspace.run_tests') {
      const id = workspace.id;
      const windowId = scope.windowId ?? '';
      const review = await appTests.review(id, signal, windowId);
      if (review.status !== 'approval') return review;
      try {
        if (!scope.windowId || !scope.onConfirm) {
          return { status: 'unavailable', message: 'Test approval is unavailable without an active app chat. Open the app chat and try again.' };
        }
        if (await scope.onConfirm({
          title: 'Run this app’s tests?', description: appTestWarning, toolSignal: signal,
          binding: { operation: tool, appId: id, revision: review.revision, review: review.token },
          details: [{ label: 'App', value: review.app }, { label: 'Revision', value: review.revision },
            { label: 'Test script', value: review.script }, ...review.tests.map(path => ({ label: 'Test file', value: path }))],
        }) !== 'confirm') return { status: 'declined', message: 'Test approval declined.' };
        return await appTests.execute(id, review.token, signal, scope.windowId);
      } finally { appTests.cancel(id, review.token, windowId); }
    }
    if (tool === 'workspace.undo_turn') {
      const turnId = designId(args.turnId, 'turn');
      let result = await projects.undoTurn(workspace.id, turnId, signal, workspace.turnId);
      if (result.confirmationRequired) {
        const paths = result.confirmationRequired;
        if (!scope.onConfirm) throw new ToolInputError({ message: 'Undo approval is unavailable without an active app chat. No files were changed.' });
        if (await scope.onConfirm({ title: unverifiedUndoTitle, description: unverifiedUndoDescription, toolSignal: signal,
          details: paths.map(path => ({ label: 'File', value: path })) }) !== 'confirm') {
          throw new ToolInputError({ message: 'Undo was not approved. No files were changed.' });
        }
        result = await projects.undoTurn(workspace.id, turnId, signal, workspace.turnId,
          current => current.length === paths.length && current.every((path, i) => path === paths[i]));
      }
      const { workspace: restored, ...output } = result;
      if (restored) {
        workspace.snapshot = restored;
        workspace.updated = restored;
      }
      return { ...output, revision: restored?.revision };
    }
    if (tool === 'expo.dev_build') {
      return expoBuild.start({ id: workspace.id, files: workspace.snapshot.files, signal,
        packages: await dependencyPins(join(apps.location(workspace.id), 'deps')) });
    }
    if (tool === 'expo.dev_build_status') return expoBuild.status({ id: workspace.id, signal });
    if (tool === 'workspace.add_package') return requestPackages(args, scope, workspace, signal);
    if (tool === 'workspace.list_packages') {
      const pins = await dependencyPins(join(apps.location(workspace.id), 'deps'));
      const faces = summaryFaces(await apps.summary(workspace.id));
      const shared = faces.mobile ? await expo.sharedPackages([]) : {};
      return { packages: Object.entries(pins).filter(([name]) => !Object.hasOwn(shared, name))
        .map(([name, version]) => ({ name, version })) };
    }
    if (tool === 'workspace.update_package' || tool === 'workspace.remove_package') {
      const action = tool === 'workspace.update_package' ? 'update' : 'remove';
      const { pins: [pin], saved } = await projects.editPackages(workspace.id, { action, requests: [packageRequest(args)] },
        packageRegistry(registry), signal, workspace.snapshot.revision);
      if (saved) workspace.snapshot = workspace.updated = saved;
      return action === 'remove' ? { name: pin.name, removed: true } : pin;
    }
    if (tool === 'apps.move_feature') return extractFeature(input, workspace, scope, signal);
    if (tool === 'apps.add_face') {
      if (args.id !== undefined && args.id !== workspace.id) throw new BadRequest('Open this app before adding a face.');
      if (args.face !== 'mobile' && args.face !== 'web') throw new BadRequest('Choose web or mobile.');
      if (!Array.isArray(input.files)) throw new BadRequest(`Send the new ${args.face} face's real screens as files; no placeholder screen is saved. Build them on core/.`);
      const guidance = args.face === 'mobile' ? await structureFor('mobile-ui') : '';
      const output = await projects.changeFace(workspace.id, args.face, signal, workspace.snapshot.revision, workspace.turnId, sourceFiles(input.files));
      workspace.snapshot = workspace.updated = output;
      return { platform: output.platform, faces: appFaces(output.platform, output.files), changed: output.changes.map(change => change.path),
        ...(guidance ? { guidance } : {}) };
    }
    if (tool === 'workspace.delete_files') {
      const deletePaths = deletionPaths(args.paths);
      checkRetryReads(scope.retryReads, workspace.snapshot.files, deletePaths);
      const output = await projects.update({ id: workspace.id, expectedRevision: workspace.snapshot.revision,
        deletePaths, signal, turnId: workspace.turnId });
      workspace.snapshot = workspace.updated = output;
      return { revision: output.revision, deleted: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.write_files' || tool === 'workspace.apply_starter') {
      if (scope.retryReads && tool === 'workspace.write_files') {
        checkRetryReads(scope.retryReads, workspace.snapshot.files, Object.keys(sourceFiles(fileEntries(input.files))));
      }
      const repair = scope.previewRepair;
      if (repair) {
        if (repair.writeAttempted) throw new ToolInputError({ message: 'This Preview repair has already attempted its one source batch.' });
        if (!sameRepairRevision(workspace.snapshot.revision, repair.revision)) throw new ToolInputError({ message: 'The source changed before repair could save.' });
        repair.writeAttempted = true;
        const paths = Object.keys(sourceFiles(fileEntries(input.files)));
        const otherFace = repair.diagnostic.kind === 'bundle' ? /^(?:apps\/)?web\// : /^(?:apps\/)?mobile\//;
        if (paths.some(path => otherFace.test(path))) {
          throw new ToolInputError({ message: 'Repair only the failing face or its shared logic.' });
        }
      }
      const guidance = !repair && args.platform === 'expo' && workspace.snapshot.platform === 'react'
        ? await structureFor('mobile-ui') : '';
      const output = tool === 'workspace.apply_starter' ? await applyStarter(workspace.id, signal, workspace.turnId)
        : await save(scopedInput, signal, false, workspace.turnId);
      if (repair) repair.writtenRevision = output.revision;
      workspace.snapshot = output;
      if (output.changes.length) workspace.updated = output;
      return { platform: output.platform, files: Object.keys(output.files),
        ...(guidance ? { guidance } : {}),
        ...checked(workspace.id, output),
        changed: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.build' || tool === 'workspace.refresh_preview') {
      const view = await projects.readPreview(workspace.id, { force: true, signal });
      const source = await projects.readSource(workspace.id, signal);
      const web = projects.lastBuild(workspace.id);
      if (view.error && (!view.needsExpoSdk || web?.ok === false && web.revision === source.revision.revisionId)) {
        onChanged(workspace.id);
        throw new ToolInputError({ message: view.error });
      }
      const status = checked(workspace.id, source);
      return view.needsExpoSdk ? { ...status, needsExpoSdk: true } : status;
    }
    throw new BadRequest('Tool unavailable in this chat.');
  }

  function deletionPaths(value: unknown) {
    if (!Array.isArray(value) || !value.length || value.length > maxDeleteFiles
      || value.some(path => typeof path !== 'string' || !isSourcePath(path)) || new Set(value).size !== value.length) {
      throw new ToolInputNormalizationError({ message: 'Provide distinct editable source paths to delete.' });
    }
    return value as string[];
  }

  async function confirmation(tool: string, args: unknown, signal: AbortSignal): Promise<Confirmation | undefined> {
    if (isSkillsTool(tool)) return skillsTools.confirmation(tool, object(args));
    if (tool === 'plugins.remove') return plugins.removeConfirmation(object(args).id);
    if (tool === 'agent_plugins.uninstall') return agentPlugins.uninstallConfirmation(object(args).id);
    if (tool === 'secrets.delete') {
      const row = await secrets.findForRemoval(object(args).id);
      if (!row) return;
      const app = row.appId ? await apps.summary(row.appId).catch(() => undefined) : undefined;
      if (row.appId && !app) return;
      const label = app ? `${app.name} · ${app.id.slice(0, 8)}` : 'Jenzi (all projects)';
      return { title: `Delete ${row.name} from ${label}?`, description: 'The saved credential will be removed. Its value is not shown.',
        details: [{ label: 'Secret', value: row.name }, { label: 'Scope', value: row.appId ?? 'Jenzi' }] };
    }
    if (tool === 'apps.trash') {
      const app = await apps.summary(string(object(args).id, 36)).catch(() => undefined);
      if (!app) return;
      return { title: `Move ${app.name} · ${app.id.slice(0, 8)} to Trash?`, description: 'Trash keeps the app. You can restore it from Trash.',
        details: [{ label: 'App', value: app.name }, { label: 'App ID', value: app.id }] };
    }
    if (tool === 'trash.purge') return { title: 'Delete these items permanently?',
      description: 'The selected items cannot be restored after this action.', details: await trash.describe(object(args).ids, signal) };
    if (tool === 'workspace.terminal') {
      const action = string(object(args).action, 12);
      return { title: 'Allow this terminal action?', description: 'This acts on the open Workbench only.',
        details: [{ label: 'Action', value: action }] };
    }
    if (tool === 'expo.dev_build') {
      return { title: 'Start an Expo cloud build?',
        description: 'Expo builds this app’s mobile face in the cloud with your Expo access token. It uses your Expo build quota, and Expo may charge for it. Nothing is published to a store.',
        details: [{ label: 'Platform', value: 'Android' }, { label: 'Build', value: 'Development build (APK)' },
          { label: 'Builds used this month', value: `${await expoBuild.usage()} in this Jenzi profile (UTC), excluding other devices and tools` },
          { label: 'Account', value: 'Your Expo account, token from Secrets' }] };
    }
    if (tool === 'workspace.update_package' || tool === 'workspace.remove_package') {
      const { name, version } = packageRequest(object(args));
      const update = tool === 'workspace.update_package';
      return { title: update ? 'Update this app package?' : 'Remove this app package?',
        description: (update ? 'npm will save the resolved version.' : 'Imports in this app may stop working.') +
          ' npm may download dependencies with installation scripts disabled. Jenzi updates editable package manifests.',
        details: [{ label: 'Package', value: name }, ...(update ? [{ label: 'Requested version', value: version ?? 'latest' }] : []),
          { label: 'Registry', value: packageRegistry(registry) }] };
    }
    if (tool !== 'workspace.delete_files') return;
    return { title: 'Delete these source files?', description: 'Jenzi checks the build before saving this deletion.',
      details: deletionPaths(object(args).paths).map(path => ({ label: 'File', value: path })) };
  }

  function registrations(scopeOf: (input: { runId: string }) => AgentToolScope | null, principalId: string): ToolRegistration[] {
    // Jini supplies the filter schema, permission check and result. The host binds the actual
    // ToolExecutor scope before Jini sees the source, so counts can't reveal another app.
    const readScope = new AsyncLocalStorage<{ appId?: string }>();
    const [published] = buildServerLogsRegistrations({
      workspaceId: observabilityWorkspaceId,
      authorize: async ({ principalId: requester, workspaceId, permission }) => ({
        allowed: requester === principalId && workspaceId === observabilityWorkspaceId && permission === 'system.read',
        reason: 'Local owner diagnostics are read-only.',
      }),
      serverLogs: { read: () => {
        const scope = readScope.getStore();
        return scope ? observability.source(scope.appId).read() : { capturing: false, entries: [] };
      } },
    });
    const logs: ToolRegistration = {
      ...published!,
      descriptor: { ...published!.descriptor, description: incidentTool.description, inputSchema: incidentTool.inputSchema },
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? published!.policy.authorize(input) : 'deny' },
      handler: (input, options) => {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const filters = incidentFilters(object(input.input));
        return whileToolRuns(scope.onToolActivity, async () => readScope.run({ appId: scope.workspace?.id },
          () => published!.handler({ ...input, input: filters }, options)));
      },
    };
    const settings = execution.toolRegistrations(async ({ ctx, key, scope: level, value, reason }) => {
      const scope = scopeOf({ runId: ctx.run.id });
      if (!scope?.onConfirm) throw new ToolInputError({ message: 'Settings approval is unavailable without an active chat.' });
      if (level !== (key.startsWith('localCli.') ? 'user' : 'workspace') ||
        typeof value !== 'string' || (key === 'localCli.model' ? !isLocalModelSelection(value) : value.length > 130)) {
        throw new ToolInputError({ message: 'Choose a valid mode or model at its listed scope.' });
      }
      const previous = await execution.load();
      const runtime = key === 'byok.model' ? previous.byok.providerId : key === 'localCli.model' ? previous.localCli.agentId : null;
      const details = [{ label: 'Setting', value: key }, { label: 'New value', value: value || 'Default' }];
      if (runtime) details.push({ label: 'Runtime', value: runtime });
      if (await scope.onConfirm({ title: 'Change AI agent settings?', description: reason, details, toolSignal: ctx.signal }) !== 'confirm') return false;
      ctx.signal.throwIfAborted();
      const current = await execution.load();
      if (key === 'byok.model' && current.byok.providerId !== previous.byok.providerId ||
        key === 'localCli.model' && current.localCli.agentId !== previous.localCli.agentId) {
        throw new ToolInputError({ message: 'The runtime changed while the card was open. Request a fresh confirmation.' });
      }
      return true;
    }).map((registration): ToolRegistration => ({
      ...registration,
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? registration.policy.authorize(input) : 'deny' },
      async handler(input, options) {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const result = await whileToolRuns(scope.onToolActivity, async () => registration.handler(input, options));
        if (registration.descriptor.id === 'settings_set_value') scope.onExecutionSettingsChanged?.();
        return result;
      },
    }));
    const integrationTools = (integrations?.registrations(scopeOf) ?? []).map((registration): ToolRegistration => ({
      ...registration,
      policy: { authorize: input => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? registration.policy.authorize(input) : 'deny' },
      handler: (input, options) => {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        return whileToolRuns(scope.onToolActivity, async () => registration.handler(input, options));
      },
    }));
    const entryTools = appEntryRegistrations(runId => {
      const scope = scopeOf({ runId });
      if (!scope?.appEntries || !scope.workspace || !scope.ownerEntries) return;
      return { entries: scope.ownerEntries, onConfirm: scope.onConfirm, onToolActivity: scope.onToolActivity };
    }, principalId);
    const memory = readMemorySnapshot ? [bindMemoryReadTool(readMemorySnapshot, scopeOf, principalId)] : [];
    const storeTools = fixtureStatus ? [fixtureStatus(scopeOf, principalId)] : [];
    return [logs, ...storeTools, ...memory, ...settings, ...integrationTools, ...entryTools, ...toolIds.map(catalogEntry).map<ToolRegistration>(({ tool, capability }) => {
      // Shipping plans and package selection own their own review inside callFromAgent.
      const review = tool !== 'shipping.push' && tool !== 'shipping.publish' && tool !== 'workspace.add_package' &&
        (tool === 'workspace.terminal' || needsApproval(isDesignTool(tool) ? [designCapabilities[tool].risk] : effects[tool]));
      const scoped = (runId: string) => {
        const scope = scopeOf({ runId });
        return scope && availableIn(tool, Boolean(scope.workspace)) ? scope : null;
      };
      return {
        descriptor: { id: tool, description: capability.description,
          // The handler normalizes legacy path maps, but the model gateway validates before it runs.
          inputSchema: tool === 'workspace.write_files' ? {
            ...capability.inputSchema,
            properties: { ...capability.inputSchema.properties, files: { description: filesInput.description, anyOf: [
              filesInput, { type: 'object', minProperties: 1, maxProperties: maxAgentBatchFiles, additionalProperties: { type: 'string' } },
            ] } },
          } : capability.inputSchema,
          readOnly: capability.risk === 'read', inputExample: capability.inputExample,
          // A package request can spend 90s waiting for the owner and another 90s in npm.
          // A share can wait for Metro startup and both native bundle checks.
          // Test review and npm already have separate deadlines. A shared descriptor timer cuts into the runner's budget.
          timeoutMs: tool === 'workspace.run_tests' ? undefined
            : tool === 'workspace.phone_qr' ? 360_000
            : tool === 'shipping.push' || tool === 'shipping.publish' || tool === 'workspace.add_package' ? 275_000
            : tool === 'shipping.publish_plan' || tool.startsWith('workspace.') || tool === 'expo.dev_build' || tool === 'expo.dev_build_status'
              ? 150_000 : 30_000 },
        ...(tool === 'workspace.write_files' || tool === 'apps.add_face' ? { normalizeInput: normalizeWriteBatch } : {}),
        policy: { async authorize({ principal, run, input }) {
          const scope = scoped(run.id);
          if (principal.id !== principalId || !scope) return 'deny';
          if (isSkillsTool(tool)) {
            const message = findCapabilityInputError({ capability, input: object(input) });
            if (message) throw new ToolInputNormalizationError({ message });
          }
          if (tool === 'secrets.delete' && !await canDeleteSecret(object(input).id, scope)) return 'deny';
          // The Dashboard can request any app. A bound chat may only show
          // an approval for its own app, even if a sibling ID is already known.
          if (tool === 'apps.trash' && scope.workspace && object(input).id !== scope.workspace.id) return 'deny';
          if (tool === 'workspace.delete_files') deletionPaths(object(input).paths);
          if (tool === 'workspace.add_package' || tool === 'workspace.update_package' || tool === 'workspace.remove_package') {
            const requests = tool === 'workspace.add_package' ? packageRequests(object(input)) : [packageRequest(object(input))];
            packageRegistry(registry);
            const app = scope.workspace && await apps.summary(scope.workspace.id);
            if (!app) throw new ToolInputNormalizationError({ message: 'Open an app before changing its packages.' });
            const faces = summaryFaces(app);
            for (const { name } of requests) {
              const refusal = packageRefusal(name, { platform: app.platform, faces });
              if (refusal) throw new ToolInputNormalizationError({ message: refusal });
            }
            if (tool !== 'workspace.add_package') {
              const shared = faces.mobile ? await expo.sharedPackages([]) : undefined;
              const pins = await dependencyPins(join(apps.location(app.id), 'deps'));
              const refusal = packageEditRefusal(requests[0].name, pins, shared);
              if (refusal) throw new ToolInputNormalizationError({ message: refusal });
            }
          }
          return 'allow';
        } },
        handler: async (context, options) => {
          const { run, input, signal } = context;
          const scope = scoped(run.id);
          if (!scope) throw new BadRequest('Tool unavailable in this chat.');
          const app = scope.workspace;
          return whileToolRuns(scope.onToolActivity, async () => observability.withApp(app && { appId: app.id, revision: app.snapshot.revision.revisionId }, async () => {
            try {
              if (review) {
                await reviewTool(tool, context, options, scope, confirmation);
                signal.throwIfAborted();
                if (scoped(run.id) !== scope) throw new ToolInputError({ message: 'This chat is no longer active. Request a new review.' });
              }
              return await (isSkillsTool(tool) ? skillsTools.execute(tool, context) : callFromAgent(tool, object(input), scope, signal));
            } catch (error) {
              if (error instanceof BadRequest || error instanceof FacesManifestError || error instanceof ExpoSetupRequired) {
                throw new ToolInputError({ message: error.message });
              }
              if (app && !signal.aborted && !(error instanceof ToolInputError)) {
                throw delegatedFailure(tool, error, observability.reporter);
              }
              throw error;
            }
          }));
        },
      };
    })];
  }

  function phoneWindow(scope: AgentToolScope, id: string) {
    if (!scope.windowId || scope.workspace?.id !== id ||
        (scope.pageContext?.page === 'workspace' && scope.pageContext.appId !== id)) {
      throw new BadRequest('Use the chat in this app’s Jenzi window to control its phone preview.');
    }
    return scope.windowId;
  }

  async function controlPhone(scope: AgentToolScope, workspace: WorkspaceScope, args: Record<string, unknown>, signal: AbortSignal) {
    const { id } = workspace;
    if (!appFaces(workspace.snapshot.platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
    const windowId = phoneWindow(scope, id);
    const { action, target } = args;
    const sessionId = string(args.sessionId, 36);
    const runtime = expo.phone.runtime(id, sessionId);
    if (!runtime) throw new BadRequest('The phone session changed. Read workspace.phone_logs again.');
    const individual = action === 'capture' || action === 'openDebugger';
    const connected = () => runtime.snapshot().devices.some(device => device.id === target);
    if (individual ? !connected() : target !== undefined) {
      throw new BadRequest('Select a connected device for capture or debugging. Omit target for Expo broadcasts.');
    }
    const result = await runtime.control(action, target, signal).catch(() => {
      signal.throwIfAborted();
      throw new BadRequest('Could not reach the phone. Check the connection in Expo Go.');
    });
    signal.throwIfAborted();
    if (phoneWindow(scope, id) !== windowId || expo.phone.runtime(id, sessionId) !== runtime || (individual && !connected())) {
      throw new BadRequest('The connected phone changed. Read workspace.phone_logs again.');
    }
    if (action !== 'capture') return { sent: true, action };
    if (!result.screenshot) throw new BadRequest('Capture unavailable. Reconnect in Expo Go or attach a screenshot manually.');
    // Jini forwards typed MCP content to the model. Never serialize the screenshot as chat text.
    return { content: [{ type: 'image', mimeType: 'image/png', data: result.screenshot }] };
  }

  async function phoneConflict(id: string) {
    const other = expo.phone.otherShare(id);
    if (!other) return;
    const { name } = await apps.summary(other.id);
    if (expo.phone.sessionId(other.id) !== other.sessionId) return;
    return { ...other, name, message: 'The phone preview is in use by “' + name + '”. Ask the owner to stop it in Preview before switching apps.' };
  }

  async function requestPhoneShare(scope: AgentToolScope, workspace: WorkspaceScope, action: 'start' | 'restart', signal: AbortSignal) {
    const { id, snapshot: { revision } } = workspace;
    const windowId = phoneWindow(scope, id);
    const sessionId = expo.phone.sessionId(id);
    const source = await projects.readSource(id, signal);
    signal.throwIfAborted();
    if (phoneWindow(scope, id) !== windowId || expo.phone.sessionId(id) !== sessionId ||
      source.revision.revisionId !== revision.revisionId || source.revision.generation !== revision.generation) {
      throw new BadRequest('The app or phone session changed. Check the current revision and try again.');
    }
    // The owner stream alone receives the URL. The tool waits for verified readiness, not Metro exit.
    await openPhonePreview(id, signal, () => {}, undefined, { assistant: { action, source } });
    return { status: expo.phone.status(id) };
  }

  async function openPhonePreview(id: string, signal: AbortSignal, send: (url: string, revision: string, notice?: string) => void,
    lastGood?: string, { assistant, session, clearSession, update }: { assistant?: { action: 'start' | 'restart'; source: WorkspaceSource };
      session?: number; clearSession?: string; update?: Parameters<typeof expo.phone.open>[0]['update'] } = {}) {
    let source: WorkspaceSource | undefined;
    const joinShare = !assistant && !lastGood && !clearSession ? { session, send } : undefined;
    const onEnd = assistant ? () => onChanged(id) : undefined;
    await expo.phone.open({ id, signal, assistant: assistant?.action, clearSession, joinShare, onEnd, update,
      // An owner who opened a previous working version deliberately pinned that revision.
      onChecked: lastGood ? undefined : (revision, files) => {
        projects.rememberPhone(id, revision, files);
        onChanged(id);
      },
      onFailure(revision, error) {
        projects.rememberBuildFailure(id, revision, error, 'mobile');
        onChanged(id);
      },
      send(url, notice) {
        // Metro publishes only after both native bundles have compiled.
        if (!source) throw new BadRequest('No phone source was staged.');
        if (!lastGood) projects.rememberPhone(id, source.revision.revisionId, source.files);
        send(url, lastGood ?? source.revision.revisionId, notice);
        onChanged(id);
      },
      async prepare(signal, refresh) {
        const app = await apps.summary(id);
        if (!summaryFaces(app).mobile) throw new BadRequest('This app does not use Expo.');
        source = !refresh && assistant ? assistant.source : await projects.readSource(id, signal);
        const previous = lastGood && projects.lastPhone(id);
        if (lastGood && (!previous || lastGood !== previous.revision)) throw new BadRequest('That checked phone version is no longer available.');
        const files = previous ? previous.files : source.files;
        if (!refresh && app.platform !== 'linked' && !await expo.installed()) throw new ExpoSetupRequired();
        const linked = app.platform === 'linked' ? await expo.linked.phone(id, files) : undefined;
        return { app, files, linked, revision: lastGood ?? source.revision.revisionId, layout: sourceLayout(Object.keys(files)),
          appModules: join(apps.location(id), 'deps', 'node_modules') };
      },
    }).catch(error => {
      if (source && !lastGood && !signal.aborted) {
        projects.rememberBuildFailure(id, source.revision.revisionId, error, 'mobile');
        onChanged(id);
      }
      throw error;
    });
  }

  return { dispatch, shipping, design, registrations, confirmation, beginTurn: projects.beginTurn, finishTurn: projects.finishTurn, openPreviewView,
    clearReactRestore: projects.clearReactRestore, readSource: projects.readSource, openPhonePreview,
    lastGoodPhone(id: string) {
      const failed = projects.lastBuild(id, 'mobile');
      const previous = projects.lastPhone(id);
      return failed && !failed.ok && previous && previous.revision !== failed.revision ? previous.revision : undefined;
    },
    checkedPhoneRevision: expo.phone.checkedRevision, assistantPhoneSession: expo.phone.assistantSession, liveMetro: expo.phone.liveMetro,
    phoneRuntime: expo.phone.runtime, phoneSessionId: expo.phone.sessionId, phoneConflict, androidPhone,
    stopPhonePreview: (id: string) => stopLivePhonePreview(expo.phone, id),
    engineToolCatalog: (workspace: boolean, appEntries?: boolean, repair?: boolean) =>
      [...engineToolCatalog(workspace, appEntries, !!readMemorySnapshot),
        ...(workspace && fixtureStatus ? [domainCatalogEntry(storeReadiness)] : [])].filter(({ tool }) => !repair || repairTools.has(tool)),
    appEntriesAvailable: async (id: string) => hasReactWeb(await apps.summary(id)) && await appBackend.available(id),
    expoInstalled: (platform: 'expo' | 'linked') => platform === 'linked' ? expo.linked.installed() : expo.installed(),
    installApprovedExpo: (platform: 'expo' | 'linked', signal: AbortSignal) =>
      platform === 'linked' ? expo.linked.installApproved(signal) : expo.installApproved(signal),
    watchSource: projects.watchSource, readApp: apps.summary, lastBuild: projects.lastBuild, root: apps.root, managedServer,
    async close() { await managedServer.close(); await projects.close(); },
    reconcilePreview: projects.reconcilePreview, linkedMarker: projects.linkedMarker };
}
