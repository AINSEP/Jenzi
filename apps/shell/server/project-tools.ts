import { join } from 'node:path';
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import { setTimeout as delay } from 'node:timers/promises';
import { createAppTests } from './app-tests.ts';
import { createManagedServer } from './local-server.ts';
import { inspectChat, type RecentRuns } from './chat-inspection.ts';
import { testPaths } from './app-test-layout.ts';
import { maxSourcePathLength } from '../src/shared/contracts.ts';
import { planFeature } from './move-feature.ts';
import { storeReadiness, type bindStorePublishing } from './composition/slices/store-publishing.ts';
import { type ReadMemorySnapshot, type ShellObservability } from './composition/observability.ts';
import type { ExpoDownloadAction, PreviewViewLease } from '../composition/preview-contract.ts';
import type { ExecutionSettings } from './composition/slices/execution.ts';
import type { SkillsManagementTools } from './composition/slices/skills.ts';
import { isPluginsTool, type bindPlugins } from './composition/slices/plugins.ts';
import { isAgentPluginTool, type AgentPluginToolId, type bindAgentPlugins } from './composition/slices/agent-plugins.ts';
import { bindExpoBuild, buildTarget, type EasRunner } from './composition/slices/expo-build.ts';
import { bindShipping, isShippingTool, type ShippingTransport } from './composition/slices/shipping.ts';
import { timedClients, timedFetch } from './composition/call-timings.ts';
import { type bindAppBackend } from './composition/slices/app-backend.ts';
import type { bindIntegrations } from './composition/slices/integrations.ts';
import type { LocalAccessPolicy } from './local-access.ts';
import { bindExpoPreview, bindWorkspacePreview, buildCheck, InvalidBoardCommand, phoneCaptureHtml, stopLivePhonePreview, type LinkedPreviewListeners } from './composition/slices/preview.ts';
import { bindAppDirectory, newPhoneStarter, workspaceScaffold } from './composition/slices/apps.ts';
import { bindSecrets } from './composition/slices/secrets.ts';
import { createAppearance } from './composition/slices/appearance.ts';
import { bindDesignTools, bindTrash, type DesignTools, type DesignTurn } from './composition/slices/trash.ts';
import { dependencyPins, linkedPackageEdits, packageRequest, packageRequests, packageRegistry } from './dependencies.ts';
import { previewPackages, usedSharedPackages } from './shipping-packages.ts';
import { ToolInputError } from '@jini-ai/core';
import { findCapabilityInputError } from '@jini-ai/core/contracts/capabilities';
import { appFaces, appKind, appPlatforms, supportsLocalAppBackend, summaryFaces, type AppFaces, unverifiedUndoTitle, unverifiedUndoDescription, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../src/shared/contracts.ts';
import { designPath, type OpenBoard } from '../src/shared/design.ts';
import { appAdminPath, appAdminSection, pagePaths, pageTabs, workbenchTab, workbenchTabId, workspaceLandingPath, workspacePhonePath, type PageContext } from '../src/shared/shell-pages.ts';
import type { PortPlan } from './port-plan.ts';
import { sameRepairRevision, type PreviewRepairTurn } from './preview-repair.ts';
import { checkAppCode } from './app-code-checks.ts';
import { maxPreviewErrorLength, redactPreviewMessage } from '../src/shared/preview-errors.mjs';
import { createProjects, isSourcePath } from './projects.ts';
import { phoneLogsResult, phoneRuntimeErrors } from './phone-logs.ts';
import { createAndroidPhone } from './android-phone.ts';
import type { AndroidPhoneRun } from './android-driver.ts';
import { assetFiles, type ChatFile } from './asset-sources.ts';
import { expoDependencies, offlineTodoFiles, phoneSwitch, unusedPhoneStarterHooks } from './starter.ts';
import { BadRequest, catalogEntry, domainCatalogEntry, engineToolCatalog, fileEntries, isDesignTool,
  object, openablePages, string, type ProjectTool } from './project-tool-catalog.ts';

import { bindProjectToolPolicy, deletionPaths, type Confirmation } from './project-tool-policy.ts';
import { bindProjectPhone } from './project-tool-phone.ts';
import { bindAppMediaTools, isAppMediaTool } from './app-media-tools.ts';

export { BadRequest, engineToolCatalog, isLocalModelSelection, object, serverLogsToolId, string } from './project-tool-catalog.ts';

type ExpoKind = 'expo' | 'linked';
/** Leaves most of the phone_qr time limit for Metro and both bundle checks. */
const expoWaitMs = 150_000;

export type WorkspaceScope = { id: string; snapshot: WorkspaceSource; updated?: WorkspaceSource; turnId?: string; renamedApp?: AppSummary };
export type AgentToolScope = { chatFiles?: ChatFile[]; retryReads?: Map<string, string>; previewRepair?: PreviewRepairTurn; ainsep?: ReturnType<typeof import('./ainsep-tools.ts').ainsepRun>; workspace?: WorkspaceScope; onCreated?: (appId: string) => void; designTurn?: DesignTurn; onConfirm?: (card: Confirmation) => Promise<'confirm' | 'deny'>; cwd?: string; resumeSessionId?: string | null; onToolActivity?: () => void; onAppLink?: (route: string, label: string) => void; onLanding?: (event: Extract<WindowEvent, { type: 'navigate' | 'history' }>) => void; onTerminal?: (event: Extract<WindowEvent, { type: 'terminal' }>) => void; onLocalAccessChanged?: (mode: 'open' | 'locked') => void; onExecutionSettingsChanged?: () => void; onAppsPurged?: (appIds: readonly string[]) => void; windowId?: string; pageContext?: PageContext | null; userMessage?: string; replyLength?: 'short' | 'detailed'; preferSubagents?: boolean; nativeCapabilities?: NativeCapabilities; folders?: string[]; appEntries?: boolean };

/** Honor direct stay-put instructions even if the model still calls apps.open. */
function asksToStay(message: string) {
  const request = message.replace(/[’‘]/g, "'").replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`/g, ' ');
  return /\b(?:do not|don't|never|without)\s+(?:navigate(?: away)?|switch(?:ing)? (?:tabs|pages|views|windows)|(?:leave|change) (?:this|the current) (?:tab|page|view|screen|window)|move me)\b/i.test(request)
    || /(?<!do not )(?<!don't )(?<!never )\b(?:stay|remain)\s+(?:right\s+)?(?:here|(?:on|in)\s+(?:(?:this|the current|my current)\s+(?:tab|page|view|screen|window)|Code|Diff|Preview|Design|Board))\b/i.test(request)
    || /\b(?:keep me here|keep (?:this|the current) (?:tab|page|view|screen|window) (?:open|selected))\b/i.test(request);
}

function openShellPage({ args, scope, queued }: { args: Record<string, unknown>; scope: AgentToolScope; queued: boolean }) {
  const page = args.page as typeof openablePages[number];
  const tab = args.tab as string | undefined;
  const tabs = pageTabs[page] ?? [];
  if (tab !== undefined && !tabs.includes(tab)) {
    throw new BadRequest(tabs.length ? `The ${page} page has these tabs: ${tabs.join(', ')}.` : `The ${page} page has no tabs to choose. Leave tab out.`);
  }
  const route = pagePaths[page] + (tab === undefined ? '' : '?tab=' + tab);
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
function sourceFiles(files: unknown[]): Files {
  if (!files.length) throw new BadRequest('Provide a non-empty batch of project files.');
  const paths = new Set<string>();
  return Object.fromEntries(files.map((entry) => {
    const { path, content, ...extra } = object(entry);
    if (Object.keys(extra).length || typeof path !== 'string') throw new BadRequest('Each file must have a string path and content.');
    if (!isSourcePath(path)) throw new BadRequest(`Unsupported source path: ${path}`);
    if (paths.has(path)) throw new BadRequest(`Send each path only once: ${path}`);
    paths.add(path);
    if (typeof content !== 'string') throw new BadRequest(`Send each file's content as text: ${path}`);
    return [path, content];
  }));
}

function retryAssetReads(scope: AgentToolScope, workspace: WorkspaceScope, paths: string[]) {
  if (!scope.retryReads) return;
  for (const path of paths) {
    const asset = workspace.snapshot.assets?.[path];
    if (asset && scope.retryReads.get('asset:' + path) !== asset.sha256) {
      throw new BadRequest(`Read ${path} with workspace.read before replacing or deleting it.`);
    }
  }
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
export function createProjectTools(dataDir: string, shellOrigin: string, onChanged: (id: string, source?: { generation?: number }) => void, portPlan: PortPlan,
  linkedPreview: LinkedPreviewListeners | undefined, previewObservation: (id: string, windowId?: string, limit?: number) => PreviewObservation,
  plugins: Awaited<ReturnType<typeof bindPlugins>>, agentPlugins: Awaited<ReturnType<typeof bindAgentPlugins>>, observability: ShellObservability,
  execution: ExecutionSettings, skillsTools: SkillsManagementTools, appBackend: ReturnType<typeof bindAppBackend>,
  integrations: ReturnType<typeof bindIntegrations> | undefined, ownerId: string, access: LocalAccessPolicy, structureFor: (platform: string, appId?: string) => Promise<string>, shippingTransport?: ShippingTransport,
  readMemorySnapshot?: ReadMemorySnapshot, fixtureStatus?: ReturnType<typeof bindStorePublishing>['registration'], easRunner?: EasRunner,
  localServerLanAddress?: () => string | undefined, androidPhoneRun?: AndroidPhoneRun, recentRuns?: RecentRuns) {
  const managedServer = createManagedServer(portPlan, localServerLanAddress);
  managedServer.onOriginChange(onChanged);
  const expo = bindExpoPreview(dataDir, shellOrigin, portPlan, linkedPreview, managedServer.origin, observability.reporter,
    timedFetch(observability.outbound));
  const androidPhone = createAndroidPhone(expo.phone.androidShare, androidPhoneRun);
  const apps = bindAppDirectory(dataDir, message => { throw new BadRequest(message); });
  const projects = createProjects({ ...apps, scaffold: workspaceScaffold },
    host => ({ ...bindWorkspacePreview(apps.location, expo, host), syncPhone: expo.phone.sync }), onChanged, observability.reporter);
  const openPreviewView = (id: string): PreviewViewLease => expo.openView(id, projects.isLiveReact);
  const design: DesignTools = bindDesignTools(dataDir, projects.readDesignScreenAsset);
  const { designId } = design;
  const secrets = bindSecrets(dataDir, apps.list, observability.reporter);
  const trackClient = timedClients(observability.outbound);
  const shipping = bindShipping({ projects: { location: apps.location, summary: apps.summary, readShippingSource: projects.readShippingSource }, appBackend, origin: shellOrigin, ownerId, secrets, transport: shippingTransport, reporter: observability.reporter,
    trackClient });
  const expoBuild = bindExpoBuild({ dataDir, secrets, run: easRunner });
  // A cloud build installs from package.json alone: the app's own pins, plus the shared SDK packages it uses.
  const cloudPackages = async (id: string, source: { platform: string; files: Record<string, string> },
    target: { platform?: unknown; profile?: unknown }) => {
    const pins = await dependencyPins(join(apps.location(id), 'deps'));
    const linked = source.platform === 'linked';
    const extra = linked && buildTarget(target)?.profile === 'development' ? ['expo-dev-client'] : [];
    const shared = await usedSharedPackages(source, expo.sharedRequirements, workspaceScaffold.isAppTestPath, extra);
    const edits = linked ? linkedPackageEdits(source.files, pins) : {};
    return linked ? { linked, packages: edits, replacePackages: Object.keys(edits), phonePackages: shared }
      : { packages: { ...pins, ...shared } };
  };
  const testApp = createAppTests({ readSource: projects.readSource, root: apps.root });
  const appearance = createAppearance(dataDir, observability.reporter);
  const trash = bindTrash(dataDir, { listApps: apps.list, readApp: apps.summary, design, clearProjectSecrets: secrets.clearProject,
    withAppRemoval: (target, move) => projects.withAppRemoval(target, async () => {
      await managedServer.remove(target.id);
      if (target.permanent) await appBackend.purge(target.id);
      else await appBackend.release(target.id);
      return move();
    }),
  });
  const { phoneSnapshot, phoneWindow, controlPhone, phoneConflict, requestPhoneShare, openPhonePreview } =
    bindProjectPhone({ apps, expo, projects, onChanged, isTest: workspaceScaffold.isAppTestPath, reporter: observability.reporter });
  const expoInstalled = (kind: ExpoKind) => kind === 'linked' ? expo.linked.installed() : expo.installed();
  /** Preview's view of the download phone_qr also uses. Only a retry repeats a failed one. */
  async function expoDownload(id: string, kind: ExpoKind, action: ExpoDownloadAction) {
    // A phone preview that is starting asks this again and again, so it must not make every view read the app again.
    if (action === 'packages') return { ...await expo.expoDownload.status(kind), packages: [...expo.phone.downloading(id)] };
    const { state } = await expo.expoDownload.status(kind);
    const tell = () => onChanged(id);
    // Watching a running download is enough to be told when it finishes.
    if (state === 'downloading') expo.expoDownload.current(kind)?.waiting.set(id, tell);
    else if (action !== 'status' && (state === 'needed' || action === 'retry' && state === 'failed')) {
      expo.expoDownload.start(kind, id, tell);
    }
    const result = await expo.expoDownload.status(kind);
    // Whoever asks here has a view that says Expo is missing. Have it read again when it is not.
    if (result.state === 'installed') tell();
    return result;
  }
  /** What the phone apps here use of Expo's catalog, so that cleanup keeps it. */
  async function packagesInUse() {
    const shared = await expo.sharedPackages([]);
    const starter = await expo.linked.sdkModules().catch(() => undefined);
    const names = new Set<string>();
    for (const app of await apps.list()) {
      if (!summaryFaces(app).mobile) continue;
      try {
        const { files } = await projects.readSource(app.id, AbortSignal.timeout(30_000));
        const modules = [join(apps.location(app.id), 'deps', 'node_modules'), ...starter ? [starter] : []];
        for (const name of await previewPackages({ platform: app.platform, files }, modules, shared, workspaceScaffold.isAppTestPath)) names.add(name);
      } catch (error) {
        // Its packages are fetched again when it opens.
        observability.reporter.record({ error, step: 'Read which Expo packages an app uses', operation: 'jenzi.preview' });
      }
    }
    return [...names];
  }
  /** Returns when the work settles or the wait runs out, whichever is first. */
  async function waitFor(work: Promise<void>, signal: AbortSignal) {
    const timer = new AbortController();
    try { await Promise.race([work, delay(expoWaitMs, undefined, { signal: AbortSignal.any([signal, timer.signal]) })]); }
    finally { timer.abort(); }
  }
  const registry = process.env.JENZI_NPM_REGISTRY;
  const appMedia = bindAppMediaTools({ profile: dataDir, trackClient, trackSourceWork: projects.trackSourceWork, readApp: apps.summary });
  const { offerUndo, takeUndoOffer, canDeleteSecret, confirmation, registrations } = bindProjectToolPolicy({
    design, appMedia,
    apps, appBackend, secrets, trash, expo, expoBuild, plugins, agentPlugins, skillsTools, execution, integrations,
    observability, registry, readMemorySnapshot, fixtureStatus, deletionFacts: projects.deletionFacts, callFromAgent,
  });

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

  // A stale window can outlive the app. A missing file inside a live app is still a storage failure.
  const recheckApp = (id: unknown) => async (error: unknown): Promise<never> => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') await apps.find(id);
    throw error;
  };

  async function save(input: Record<string, unknown>, signal: AbortSignal, editorSave = false, turnId?: string, chatFiles?: ChatFile[]) {
    const id = string(input.id, 36);
    const patch = editorSave ? sourceFiles([{ path: input.path, content: input.content }])
      : input.files === undefined ? {} : sourceFiles(fileEntries(input.files));
    const assetPatch = editorSave ? {} : await assetFiles(input.assets, { files: chatFiles, signal, trackClient });
    if (!Object.keys(patch).length && !Object.keys(assetPatch).length) throw new BadRequest('Provide project files or assets.');
    // A new phone screen takes the starter's now unused sample hook with it, in the same revision.
    const deletePaths = !editorSave && Object.hasOwn(patch, 'mobile/src/App.tsx')
      ? unusedPhoneStarterHooks((await projects.readSource(id, signal)).files, patch) : [];
    const workspace = await projects.update({
      id, expectedRevision: revision(input.revision), patch, assetPatch, deletePaths,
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

  async function dispatchAgentPlugin(tool: AgentPluginToolId, input: Record<string, unknown>, scope?: AgentToolScope) {
    const requested = input.appId === undefined ? undefined : designId(input.appId, 'app');
    const current = scope?.workspace?.id;
    const pluginScope = tool === 'agent_plugins.enable' || tool === 'agent_plugins.disable' ? requested : requested ?? current;
    if (requested) await apps.summary(requested);
    return agentPlugins.dispatch(tool, input, pluginScope);
  }

  function dispatch<K extends keyof Operations>(tool: K, input: Operations[K]['input'], signal: AbortSignal): Promise<Operations[K]['output']>;
  function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (isShippingTool(tool)) return shipping.dispatch(tool, input, signal);
    if (isPluginsTool(tool)) return plugins.dispatch(tool, input);
    if (isAgentPluginTool(tool)) return dispatchAgentPlugin(tool, input);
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
      case 'appearance.backdrop': return appearance.backdrop(input);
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
        return apps.rename(string(input.id, 36), name, signal).catch(recheckApp(input.id));
      }
      case 'workspace.read': return projects.readWorkspace(string(input.id, 36), signal).catch(recheckApp(input.id));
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
      case 'workspace.read_source': return projects.readSource(string(input.id, 36), signal).catch(recheckApp(input.id));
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
        const source = await projects.readOutputSource(id, signal);
        const { files, assetBytes } = source;
        return expoBuild.start({ id, files, assetBytes, signal, acknowledged,
          platform: input.platform, profile: input.profile, ...await cloudPackages(id, source, input) });
      }
      case 'expo.dev_build_status': return expoBuild.status({ id: string(input.id, 36), signal });
      case 'expo.dev_build_usage': {
        const id = string(input.id, 36);
        return { ...await expoBuild.review(id), hasTests: testPaths((await projects.readSource(id, signal)).files).length > 0 };
      }
      case 'workspace.backend_admin': {
        const app = await apps.find(input.id);
        const section = input.section === undefined ? 'people' : appAdminSection(input.section);
        if (!section || !supportsLocalAppBackend(app)) throw new BadRequest('Choose an Admin section for a managed app.');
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
        if (!supportsLocalAppBackend(app)) throw new BadRequest('Local data requires a managed app with a valid layout.');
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
      case 'workspace.save_file': return save(input, signal, true).catch(recheckApp(input.id));
      case 'workspace.run_tests': return testApp(string(input.id, 36), signal);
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
      case 'workspace.write_files': return save(input, signal).catch(recheckApp(input.id));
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
      const source = await projects.readOutputSource(id, signal);
      if (!sameRepairRevision(source.revision, expected)) throw new BadRequest('Source changed. Re-read the feature before extracting it.');
      const selected = new Map<string, string>();
      const notMoved = new Set<string>();
      const files = await planFeature(source.files, input.files, { paths: Object.keys(source.assetBytes), selected, skipped: notMoved });
      const assets = Object.fromEntries([...selected].map(([path, from]) => [path, source.assetBytes[from]!]));
      const faces = appFaces('react', files);
      const phone = faces.mobile ? await structureFor('mobile-ui', id) : '';
      const app = await apps.create(name, 'react', async (newId, root) => {
        await projects.initializeFeature(newId, root, files, signal, assets);
        const current = await projects.readSource(id, signal);
        signal.throwIfAborted();
        if (!sameRepairRevision(current.revision, expected)) throw new BadRequest('Source changed. Re-read the feature before extracting it.');
      });
      return { id: app.id, name, faces, sourceUnchanged: true, ...(notMoved.size && {
        skipped: [...notMoved].map(path => ({ path, reason: 'Referenced by a URL or string. Copy it and update the path in the new app.' })),
      }),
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
      react: 'Empty React app. Write web/src/App.tsx and put each feature\'s logic and hooks in core/<feature>/.',
      expo: 'Empty Expo app. Write mobile/src/App.tsx and its hooks in core/<feature>/hooks.ts together. For example, import Host and Switch from @expo/ui, bind [quiet, setQuiet] from a useQuietMode hook in core/quiet-mode/hooks.ts and put this inside Host: ' + phoneSwitch,
      linked: 'Both starts with a task list. Read and replace the sample views in web/src/App.tsx and mobile/src/App.tsx and their shared rules in core/<feature>/. Preserve pinned manifests and entry points.',
      vue: 'Use the existing Vue layout under src/.',
    };
    return { ...app, guidance: ['Use workspace.read now.', starter[app.platform], await structureFor(app.platform, app.id),
      'Use workspace.write_files and workspace.build in this turn. Finish with apps.open on Preview.',
      app.platform === 'expo' || app.platform === 'linked' ? 'The owner starts Phone preview to check both bundles before scanning the QR.' : '',
    ].filter(Boolean).join(' ') };
  }

  /** Set when the saved revision has no preview: the files are on disk and only the preview is behind. */
  function unpublished(id: string, { revision: { revisionId } }: WorkspaceSource) {
    const build = projects.lastBuild(id);
    if (!build || build.ok || build.revision !== revisionId) return;
    return { built: false, checked: `Saved. The preview is not updated yet: ${build.error} The change is saved; do not repeat it. workspace.build retries the preview.` };
  }

  function checked(id: string, source: WorkspaceSource) {
    const revision = source.revision.revisionId;
    const failed = unpublished(id, source);
    if (failed) return { revision, ...failed };
    const kind = appKind(appFaces(source.platform, source.files));
    const build = projects.lastBuild(id);
    const files = Object.keys(source.files).length;
    if (files && kind !== 'mobile' && (!build?.ok || build.revision !== revision)) {
      return { revision, built: false, checked: 'Saved. Web compilation is pending. Check Preview for required setup or build errors.' };
    }
    return { revision, ...buildCheck(kind, files) };
  }

  /** Runs without a card (owner decision). The registry is pinned, npm scripts stay off and the revision is checked. */
  async function addPackages(args: Record<string, unknown>, workspace: WorkspaceScope, signal: AbortSignal) {
    const { id, snapshot } = workspace;
    const requests = packageRequests(args);
    signal.throwIfAborted();
    const { pins, saved } = await projects.editPackages(id, { action: 'add', requests }, packageRegistry(registry), signal, snapshot.revision);
    if (saved) workspace.snapshot = workspace.updated = saved;
    return Object.hasOwn(args, 'packages') ? { packages: pins } : pins[0];
  }

  /** Adds a face to any app by id. The chat's bound app also keeps this turn's snapshot current. */
  async function addFaceFromAgent(input: Record<string, unknown>, workspace: AgentToolScope['workspace'], signal: AbortSignal) {
    const id = input.id === undefined ? workspace?.id : string(input.id, 36);
    if (!id) throw new BadRequest('Name the app with its id from apps.list.');
    const { face } = input;
    if (face !== 'mobile' && face !== 'web') throw new BadRequest('Choose web or mobile.');
    if (!Array.isArray(input.files)) throw new BadRequest(`Send the new ${face} face's real screens as files; no placeholder screen is saved. Build them on core/.`);
    const bound = workspace?.id === id ? workspace : undefined;
    const revision = bound ? bound.snapshot.revision : (await projects.readSource(id, signal)).revision;
    const guidance = face === 'mobile' ? await structureFor('mobile-ui', id) : '';
    const output = await projects.changeFace(id, face, signal, revision, bound?.turnId, sourceFiles(input.files));
    if (bound) bound.snapshot = bound.updated = output;
    return { platform: output.platform, faces: appFaces(output.platform, output.files), changed: output.changes.map(change => change.path),
      ...(guidance ? { guidance } : {}), ...unpublished(id, output) };
  }

  async function reviewPluginInstall(scope: AgentToolScope, signal: AbortSignal, kind: 'plugin' | 'Agent plugin',
    id: string, version: string | undefined, name?: string) {
    if (!scope.onConfirm) throw new ToolInputError({ message: 'Install the plugin from a Jenzi window to review it.' });
    const decision = await scope.onConfirm({ title: `Install this ${kind}?`, toolSignal: signal,
      description: 'This adds and enables the reviewed plugin in Jenzi.',
      details: [...(name ? [{ label: 'Plugin', value: name }] : []), { label: 'ID', value: id },
        ...(version ? [{ label: 'Version', value: version }] : [])] });
    signal.throwIfAborted();
    if (decision !== 'confirm') throw new ToolInputError({ message: 'The owner denied the plugin install.' });
  }

  async function callFromAgent(tool: ProjectTool, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal, danger?: string) {
    signal.throwIfAborted();
    const workspace = scope.workspace;
    const input = (tool === 'workspace.write_files' || tool === 'apps.add_face') && args.files !== undefined
      ? { ...args, files: fileEntries(args.files) } : args;
    const error = findCapabilityInputError({ capability: catalogEntry(tool).capability, input });
    if (error) throw new BadRequest(error);
    if (tool === 'agent_plugins.install') return agentPlugins.dispatch(tool, input, scope.workspace?.id,
      ({ pluginId, version }) => reviewPluginInstall(scope, signal, 'Agent plugin', pluginId, version));
    if (isAgentPluginTool(tool)) return dispatchAgentPlugin(tool, input, scope);
    if (tool === 'plugins.install') {
      const path = string(input.path, 1024);
      if (!path) throw new BadRequest('Choose a plugin folder.');
      return plugins.installFolder({ path }, ({ id, name, version }) => reviewPluginInstall(scope, signal, 'plugin', id, version, name));
    }
    if (isPluginsTool(tool)) return dispatch(tool, input, signal);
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
    if (tool === 'apps.list') return dispatch(tool, input, signal);
    if (tool === 'apps.inspect' || tool === 'chat.run_history') {
      return inspectChat({ apps, readWorkspace: projects.readSource, recentRuns, report: error =>
        observability.reporter.record({ error, step: 'Search app code', operation: 'jenzi.workspace' }) }, tool, args, () => scope.workspace?.id, signal);
    }
    if (tool === 'apps.create') return createForTurn(input, scope, signal);
    if (tool === 'apps.open') return openApp({ args, scope, signal });
    if (tool === 'shell.page_context') return scope.pageContext ?? null;
    if (tool === 'shell.open_page' || tool === 'shell.back' || tool === 'shell.forward') return runShellNavigation({ tool, args, scope });
    if (tool === 'apps.delete' || tool === 'apps.trash') {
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
    if (tool === 'secrets.list') return secrets.list();
    if (tool === 'secrets.delete' && !await canDeleteSecret(args.id)) throw new BadRequest('Secret not found.');
    if (tool === 'trash.purge') {
      const result = await trash.purge(args.ids, signal);
      if (result.purgedAppIds.length) scope.onAppsPurged?.(result.purgedAppIds);
      return result;
    }
    if (tool === 'secrets.delete' || tool === 'trash.list' || tool === 'trash.restore') return dispatch(tool, args, signal);
    if (tool === 'apps.add_face') return addFaceFromAgent(input, workspace, signal);
    if (isAppMediaTool(tool)) return appMedia.run(tool, args, { appId: workspace?.id, files: scope.chatFiles, signal });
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
      if (!appFaces(platform, workspace.snapshot.files).mobile) {
        throw new BadRequest('Open Web Preview for this app. A phone QR requires a mobile face.');
      }
      const kind: ExpoKind = platform === 'linked' ? 'linked' : 'expo';
      const busy = await phoneConflict(id);
      if (busy && args.action !== 'show') {
        const installed = await expoInstalled(kind);
        return { status: 'busy', holder: busy.name, message: busy.message, ...(!installed && { prerequisite: 'sdk-required' }) };
      }
      if (args.action === 'stop') {
        await expo.phone.stop(id);
        return { status: 'stopped' };
      }
      let installed = await expoInstalled(kind);
      signal.throwIfAborted();
      let downloaded = false;
      if (!installed && (args.action === 'start' || args.action === 'restart')) {
        // Only the chat that could share this app's preview may start the download.
        phoneWindow(scope, id);
        const download = expo.expoDownload.start(kind, id, () => onChanged(id));
        await waitFor(download.done, signal);
        signal.throwIfAborted();
        if (download.error !== undefined) throw new BadRequest(download.error);
        if (expo.expoDownload.current(kind) === download) {
          return { status: 'downloading', message: 'The Expo SDK is downloading. Tell the owner. Check again with action "status", then start the preview.' };
        }
        installed = downloaded = true;
      }
      const download = installed ? undefined : expo.expoDownload.current(kind);
      const status: PhonePreviewStatus | 'downloading' = installed ? expo.phone.status(id)
        : download && !download.error ? 'downloading' : 'sdk-required';
      if (args.action === 'start' || args.action === 'restart') {
        const did = downloaded && { downloaded: 'Downloaded Expo SDK ' + expoDependencies.expo + ' for the phone preview. Tell the owner.' };
        if (args.action === 'start' && status !== 'stopped') return { status, ...did };
        try { return { ...await requestPhoneShare(scope, workspace, args.action, signal), ...did }; }
        catch (error) {
          const conflict = await phoneConflict(id);
          if (!conflict || signal.aborted) throw error;
          return { status: 'busy', holder: conflict.name, message: conflict.message };
        }
      }
      if (args.action === 'status') {
        await expo.phone.settled(id);
        const revision = expo.phone.checkedRevision(id);
        if (!revision) {
          const packages = expo.phone.downloading(id);
          return { status, ...(packages.length && { message: `Downloading ${packages.join(', ')} for this app. The preview starts when that is done. Check again with action "status".` }),
            ...(download?.error && { message: 'The Expo SDK download failed. Start again to retry. ' + download.error }) };
        }
        const current = (await projects.readSource(id, signal)).revision.revisionId;
        return { status, revision, stale: revision !== current || expo.phone.restartRequired(id) };
      }
      return { status: status === 'stopped' ? 'pending' : status, route: workspacePhonePath(id) };
    }
    if (tool === 'design.preview.capture') return captureDesignPreview(workspace.id, input, signal, scope);
    if (tool === 'design.screen.read') return design.readForAgent(workspace.id, args, signal);
    if (tool === 'design.undo_turn') return design.undoTurn(workspace.id, args, signal, scope.designTurn, async (board, screens) => {
      if (!scope.onConfirm) throw new ToolInputError({ message: 'Open the app chat to review which screens will move to Trash.' });
      const decision = await scope.onConfirm({ title: 'Move these Design screens to Trash?', toolSignal: signal,
        description: 'Undo will move these screens to Trash. You can restore them from Trash.',
        details: [{ label: 'Board', value: board }, ...screens.map(screen => ({ label: 'Screen', value: screen.title }))] });
      signal.throwIfAborted();
      if (decision !== 'confirm') throw new ToolInputError({ message: 'The owner denied moving these screens to Trash.' });
    });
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
        const asset = output.assets?.[path];
        if (asset) scope.retryReads?.set('asset:' + path, asset.sha256);
        if (asset && !Object.hasOwn(output.files, path)) return { path, ...asset };
        if (!Object.hasOwn(output.files, path)) throw new BadRequest('File not found in this project.');
        scope.retryReads?.set(path, output.files[path]);
        return { path, content: output.files[path] };
      }
      workspace.snapshot = output;
      return { platform: output.platform, files: Object.keys(output.files), assets: output.assets, ...(output.skipped && { skipped: output.skipped }),
        ...(args.includeRevision === true && { id: workspace.id, revision: output.revision }) };
    }
    if (tool === 'workspace.local_server') return managedServer.manage(workspace.id, args, scope, projects.readSource, signal);
    if (tool === 'workspace.terminal') {
      if (!scope.windowId || !scope.onTerminal) {
        throw new BadRequest('The terminal drawer needs a Jenzi window, and this chat has none.');
      }
      const action = args.action as Extract<WindowEvent, { type: 'terminal' }>['action'];
      scope.onTerminal({ type: 'terminal', action, appId: workspace.id });
      // Away from that Workbench, the open waits in the window and the turn lands there.
      const away = scope.pageContext?.page !== 'workspace' || scope.pageContext.appId !== workspace.id;
      if (action === 'open' && away && !asksToStay(scope.userMessage ?? '')) {
        scope.onLanding?.({ type: 'navigate', route: workspaceLandingPath(workspace.id), actor: 'agent' });
      }
      return { requested: true, action };
    }
    if (tool === 'workspace.turns') {
      return (await projects.listTurns(workspace.id)).map(({ changes, ...turn }) => ({
        ...turn, changes: changes.map(({ path, interleaved, unverified }) => ({ path, interleaved, unverified })),
      }));
    }
    if (tool === 'workspace.run_tests') return testApp(workspace.id, signal);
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
      return { ...output, revision: restored?.revision, ...(restored && unpublished(workspace.id, restored)) };
    }
    if (tool === 'expo.dev_build') {
      const source = await projects.readOutputSource(workspace.id, signal);
      if (!sameRepairRevision(source.revision, workspace.snapshot.revision)) throw new BadRequest('Source changed. Read the current revision before starting Expo.');
      return expoBuild.start({ id: workspace.id, files: source.files, assetBytes: source.assetBytes, signal,
        platform: object(args).platform, profile: object(args).profile, ...await cloudPackages(workspace.id, source, object(args)) });
    }
    if (tool === 'expo.dev_build_status') return expoBuild.status({ id: workspace.id, signal });
    if (tool === 'workspace.add_package') return addPackages(args, workspace, signal);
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
    if (tool === 'workspace.delete_files') {
      const deletePaths = deletionPaths(args.paths);
      checkRetryReads(scope.retryReads, workspace.snapshot.files, deletePaths);
      retryAssetReads(scope, workspace, deletePaths);
      const output = await projects.update({ id: workspace.id, expectedRevision: workspace.snapshot.revision,
        deletePaths, signal, turnId: workspace.turnId });
      workspace.snapshot = workspace.updated = output;
      return { revision: output.revision, deleted: deletePaths, ...(danger && { danger }),
        ...unpublished(workspace.id, output) };
    }
    if (tool === 'workspace.write_files' || tool === 'workspace.apply_starter') {
      if (scope.retryReads && tool === 'workspace.write_files') {
        if (input.files !== undefined) checkRetryReads(scope.retryReads, workspace.snapshot.files, Object.keys(sourceFiles(fileEntries(input.files))));
        if (input.assets !== undefined) retryAssetReads(scope, workspace, Object.keys(object(input.assets)));
      }
      const repair = scope.previewRepair;
      // Another writer since the failure means the diagnostic is stale; the turn's own earlier saves do not.
      if (repair && !sameRepairRevision(workspace.snapshot.revision, repair.writtenRevision ?? repair.revision)) {
        throw new ToolInputError({ message: 'The source changed before repair could save.' });
      }
      const guidance = !repair && args.platform === 'expo' && workspace.snapshot.platform === 'react'
        ? await structureFor('mobile-ui', workspace.id) : '';
      const previousAssets = workspace.snapshot.assets;
      const output = tool === 'workspace.apply_starter' ? await applyStarter(workspace.id, signal, workspace.turnId)
        : await save(scopedInput, signal, false, workspace.turnId, scope.chatFiles);
      if (repair) repair.writtenRevision = output.revision;
      workspace.snapshot = output;
      if (output.changes.length || input.assets !== undefined) workspace.updated = output;
      return { platform: output.platform, files: Object.keys(output.files),
        ...(output.skipped && { skipped: output.skipped }),
        ...(guidance ? { guidance } : {}),
        ...checked(workspace.id, output),
        changed: [...new Set([...output.changes.map(({ path }) => path),
          ...Object.entries(output.assets ?? {}).filter(([path, asset]) => previousAssets?.[path]?.sha256 !== asset.sha256)
            .map(([path]) => path)])] };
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
    engineToolCatalog: (workspace: boolean, appEntries?: boolean) =>
      [...engineToolCatalog(workspace, appEntries, !!readMemorySnapshot),
        ...(workspace && fixtureStatus ? [domainCatalogEntry(storeReadiness)] : [])],
    appEntriesAvailable: async (id: string) => supportsLocalAppBackend(await apps.summary(id)) && await appBackend.available(id),
    expoDownload,
    watchSource: projects.watchSource, trackSourceWork: projects.trackSourceWork, readApp: apps.summary, lastBuild: projects.lastBuild, root: apps.root, managedServer,
    async close() { await managedServer.close(); await projects.close(); },
    reconcilePreview: projects.reconcilePreview, tidyExpo: () => expo.tidy.start(packagesInUse), linkedMarker: projects.linkedMarker };
}
