import { createDesignTools, designCapabilities, type DesignTurn } from './design/tools.ts';
import { designId } from './design/store.ts';
import { ToolInputError, type ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError, type CapabilityDef, type CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import { appIdPattern, appPlatforms, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
import { livePreviewPath } from '../src/shared/paths.ts';
import { designPath, type OpenBoard } from '../src/shared/design.ts';
import { boardPath, workbenchTab, workbenchTabId, workspaceLandingPath, type PageContext } from '../src/shared/shell-pages.ts';
import { needsApproval, type ToolEffect } from '../src/shared/engine-policy.ts';
import { createExpoPreview } from './expo-preview.ts';
import { InvalidBoardCommand, type LinkedPreviewListeners } from './linked.ts';
import type { PortPlan } from './port-plan.ts';
import { ExpoSetupRequired } from './expo-cache.ts';
import { createProjects, isSourcePath, maxProjectFiles, maxSourceBytes } from './projects.ts';
import { offlineTodoFiles } from './starter.ts';

export class BadRequest extends Error {}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected an object.');
  return value as Record<string, unknown>;
}

export function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new BadRequest('Invalid text value.');
  return value;
}

const platformInput = { type: 'string', enum: Object.keys(appPlatforms) } as const;
const filesInput = {
  type: 'array',
  description: 'Complete source files. Each entry has a project source path and its full text content.',
  minItems: 1,
  maxItems: maxProjectFiles,
  items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } },
    required: ['path', 'content'], additionalProperties: false },
} as const;
const capabilities = {
  ...designCapabilities,
  'apps.list': { description: 'List existing Jenzi apps with their IDs, names and platforms.', risk: 'read', properties: {} },
  'apps.open': { description: 'Finish by opening the result in the calling Jenzi window. Use appId and tab (Code, Diff, Preview, Design, Board, or Phone). Use file with Code, boardId and screenId with Design, or taskId with Board. Returns the validated route and selection and queues one landing for the end of the turn. Without a caller window it only returns the destination.',
    risk: 'write', properties: {
      appId: { type: 'string' }, id: { type: 'string', description: 'Legacy alias for appId.' },
      page: { type: 'string', enum: ['workspace', 'design', 'board'] },
      tab: { type: 'string' }, file: { type: 'string' }, boardId: { type: 'string' }, screenId: { type: 'string' }, taskId: { type: 'string' },
    } },
  'shell.page_context': { description: 'Read where the user was at the start of this turn in the calling window: route, page, app ID, tab and selected file, Design board/screen, or Board task. Does not navigate.', risk: 'read', properties: {} },
  'apps.create': { description: 'Create a Jenzi project. Use react for browser, expo for mobile, or linked for the paired Web + Expo task template.', risk: 'write', properties: { name: { type: 'string' }, platform: platformInput }, required: ['name'] },
  'workspace.rename_app': { description: 'Rename the current Jenzi app. This updates its displayed name without moving or rebuilding the project.', risk: 'write', properties: { name: { type: 'string' } }, required: ['name'] },
  'workspace.read': { description: 'List the current project files. Pass a path to read that file.', risk: 'read', properties: { path: { type: 'string' } } },
  'workspace.write_files': { description: 'Save full source files as one revision. For linked apps, use apps/web/src, apps/mobile/src, and packages/core. Send files as an array of {path, content}. Existing callers may also send a path-to-content object. In an empty workspace, platform selects react or expo. React needs src/main.jsx. Expo needs a default component in src/App.tsx and logic in src/hooks.ts. The build must pass before saving.', risk: 'write', properties: { files: filesInput, platform: platformInput }, required: ['files'] },
  'workspace.apply_starter': { description: 'Apply the offline todo starter to an empty React workspace.', risk: 'write',
    properties: { starter: { type: 'string', enum: ['offline-todo'] } }, required: ['starter'] },
  'workspace.board': { description: 'Read the current linked Board, or update it with a command such as {type:"theme",id:"pastel"}, {type:"add",title:"Task"}, or {type:"toggle",id:"task-id"}. Does not edit source.',
    risk: 'write', properties: { command: { type: 'object' } } },
  'workspace.phone_qr': { description: 'Show the current Expo or linked app’s phone preview panel, check its status, or stop its LAN session. Only the owner can start sharing.',
    risk: 'write', properties: { action: { type: 'string', enum: ['show', 'status', 'stop'] } }, required: ['action'] },
  'workspace.preview_status': { description: 'Read the app’s last build and this window’s shown Preview revision and observed web runtime errors without rebuilding.',
    risk: 'read', properties: {} },
  'workspace.build': { description: 'Compile the current project and return the build result.', risk: 'write', properties: {} },
  'workspace.refresh_preview': { description: 'Rebuild Preview from the current files and notify open previews.', risk: 'write', properties: {} },
} satisfies Record<string, { description: string; risk: CapabilityDef['risk'] } & Omit<CapabilityInputSchema, 'type'>>;

type ProjectTool = keyof typeof capabilities;
type DesignTool = keyof typeof designCapabilities;
// The host classifies effects. A write's ability to change local state does not make it consequential.
const effects: Record<Exclude<ProjectTool, DesignTool>, readonly ToolEffect[]> = {
  'apps.list': ['read'], 'apps.open': ['write'], 'shell.page_context': ['read'], 'apps.create': ['write'], 'workspace.apply_starter': ['write'], 'workspace.rename_app': ['write'], 'workspace.read': ['read'], 'workspace.write_files': ['write'],
  'workspace.board': ['write'], 'workspace.phone_qr': ['write'], 'workspace.preview_status': ['read'], 'workspace.build': ['write'], 'workspace.refresh_preview': ['write'],
};

const isDesignTool = (tool: string): tool is DesignTool => Object.hasOwn(designCapabilities, tool);
const workspaceTool = (tool: string) => tool.startsWith('workspace.') || isDesignTool(tool);
const availableIn = (tool: string, workspace: boolean) => tool === 'apps.open' || tool === 'shell.page_context' || workspace === workspaceTool(tool);
const toolIds = Object.keys(capabilities) as ProjectTool[];

function catalogEntry(tool: ProjectTool) {
  const { description, risk, ...schema } = capabilities[tool];
  const capability: CapabilityDef = { id: tool.replace('.', '_'), description, risk, surface: 'server',
    inputSchema: { type: 'object', additionalProperties: false, ...schema } };
  return { tool, capability };
}
export const engineToolCatalog = (workspace: boolean) => toolIds.filter(tool => availableIn(tool, workspace)).map(catalogEntry);

export type WorkspaceScope = { id: string; snapshot: WorkspaceSource; updated?: WorkspaceSnapshot; renamedApp?: AppSummary };
export type AgentToolScope = { workspace?: WorkspaceScope; designTurn?: DesignTurn; cwd?: string; resumeSessionId?: string | null; onToolActivity?: () => void; onWindowEvent?: (event: WindowEvent) => void; windowId?: string; pageContext?: PageContext | null; userMessage?: string; replyLength?: 'short' | 'detailed'; preferSubagents?: boolean; folders?: string[] };

function fileEntries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : Object.entries(object(value)).map(([path, content]) => ({ path, content }));
}

/** Validate the whole batch before the project can build or save any file. */
function sourceFiles(files: unknown[]): Files {
  if (!files.length || files.length > maxProjectFiles) throw new BadRequest('Provide a non-empty batch of project files.');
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
  if (value === undefined || value === 'react' || value === 'expo' || value === 'linked') return value;
  throw new BadRequest('Choose React, React Native (Expo), or Web + Expo.');
}

/** The same project action entry point handles the shell and the scoped CLI tool server. */
export function createProjectTools(dataDir: string, shellOrigin: string, onChanged: (id: string) => void, portPlan: PortPlan,
  linkedPreview: LinkedPreviewListeners | undefined, previewObservation: (id: string, windowId?: string) => PreviewObservation) {
  const expo = createExpoPreview(dataDir, shellOrigin, portPlan, linkedPreview);
  const projects = createProjects(dataDir, expo, onChanged);
  const design = createDesignTools(dataDir);

  async function findApp(value: unknown) {
    if (typeof value !== 'string' || !appIdPattern.test(value)) throw new BadRequest('Invalid app ID.');
    return projects.summary(value).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new BadRequest('App not found.');
      throw error;
    });
  }

  async function openApp(args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    if (args.id !== undefined && args.appId !== undefined && args.id !== args.appId) throw new BadRequest('Provide only one app ID.');
    const app = await findApp(args.appId ?? args.id ?? scope.workspace?.id);
    const { id } = app;
    const tabName = typeof args.tab === 'string' ? args.tab.toLowerCase() : undefined;
    const tab = tabName === 'phone' ? 'Preview' : workbenchTab(tabName);
    const namedPage = tabName === 'design' || tabName === 'board' ? tabName : tab ? 'workspace' : undefined;
    if (tabName !== undefined && !namedPage) throw new BadRequest('Choose Code, Diff, Preview, Design, Board, or Phone.');
    if (tabName === 'phone' && app.platform === 'react') throw new BadRequest('This app does not use Expo.');
    const page = args.page ?? namedPage ?? (args.boardId !== undefined || args.screenId !== undefined ? 'design' : args.taskId !== undefined ? 'board' : 'workspace');
    if (namedPage && namedPage !== page) throw new BadRequest('The page and tab must match.');
    if ((args.boardId !== undefined || args.screenId !== undefined) && page !== 'design'
      || args.taskId !== undefined && page !== 'board' || args.file !== undefined && (page !== 'workspace' || tab && tab !== 'Code')) {
      throw new BadRequest('Choose a selection that belongs to the destination page.');
    }
    let destination: PageContext;
    let item = app.name;
    if (page === 'design') {
      const boardId = args.boardId === undefined ? undefined : designId(args.boardId, 'board');
      const screenId = args.screenId === undefined ? undefined : designId(args.screenId, 'screen');
      if (screenId && !boardId) throw new BadRequest('Provide the Design board ID for this screen.');
      const board = boardId ? await design.dispatch('design.board.open', id, { boardId }, signal) as OpenBoard : undefined;
      const screen = screenId ? board?.screens.find(screen => screen.id === screenId) : undefined;
      if (screenId && !screen) throw new BadRequest('Design screen not found on this board.');
      destination = { page, route: designPath(id, boardId, screenId), appId: id, boardId, screenId,
        selection: screenId ? { type: 'screen', id: screenId } : boardId ? { type: 'board', id: boardId } : undefined };
      item = screen?.title ?? board?.title ?? item;
    } else if (page === 'board') {
      if (app.platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
      const taskId = args.taskId === undefined ? undefined : string(args.taskId, 100);
      const task = taskId === undefined ? undefined : expo.linked.board(id).tasks.find(task => task.id === taskId);
      if (taskId !== undefined && !task) throw new BadRequest('Task not found on this Board.');
      destination = { page, route: boardPath(id, taskId), appId: id, taskId, selection: task && { type: 'task', id: task.id } };
      item = task?.title ?? item;
    } else {
      const file = args.file === undefined ? undefined : string(args.file, 150);
      if (file !== undefined && !Object.hasOwn((await projects.readSource(id, signal)).files, file)) throw new BadRequest('File not found in this project.');
      const landingTab = tab ?? (file ? 'Code' : undefined);
      destination = { page: 'workspace', route: workspaceLandingPath(id, landingTab, file), appId: id,
        tab: landingTab && workbenchTabId(landingTab), file, selection: file ? { type: 'file', id: file } : undefined };
      item = file ?? item;
    }
    signal.throwIfAborted();
    const legacy = Object.keys(args).length === 1 && args.id !== undefined;
    const queued = Boolean(scope.windowId && scope.onWindowEvent);
    if (queued) scope.onWindowEvent?.({ type: 'navigate', route: destination.route, ...(legacy ? {} : { actor: 'agent' }) });
    return legacy ? { app, route: destination.route } : { app, ...destination, item, queued };
  }

  async function save(input: Record<string, unknown>, signal: AbortSignal, editorSave = false) {
    const id = string(input.id, 36);
    const patch = sourceFiles(editorSave ? [{ path: input.path, content: input.content }] : fileEntries(input.files));
    const workspace = await projects.update({
      id, expectedRevision: revision(input.revision), patch,
      requestedPlatform: editorSave ? undefined : platform(input.platform), signal, editorSave,
    });
    if (editorSave && workspace.changes.length) onChanged(id);
    return workspace;
  }

  function dispatch<K extends keyof Operations>(tool: K, input: Operations[K]['input'], signal: AbortSignal): Promise<Operations[K]['output']>;
  function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (typeof tool === 'string' && tool.startsWith('design.')) return design.dispatch(tool, designId(input.id, 'app'), input, signal);
    switch (tool) {
      case 'apps.list': return projects.list();
      case 'apps.create': {
        const name = string(input.name, 80).trim();
        if (!name) throw new BadRequest('Enter an app name.');
        return projects.create(name, platform(input.platform) ?? 'react');
      }
      case 'apps.rename': {
        const name = string(input.name, 80).trim();
        if (!name) throw new BadRequest('Enter an app name.');
        return projects.rename(string(input.id, 36), name, signal);
      }
      case 'workspace.read': return projects.readWorkspace(string(input.id, 36), signal);
      case 'workspace.read_source': return projects.readSource(string(input.id, 36), signal);
      case 'workspace.board': {
        const app = await findApp(input.id);
        if (app.platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
        return expo.linked.board(app.id);
      }
      case 'workspace.preview': return projects.readPreview(string(input.id, 36), { signal });
      case 'workspace.save_file': return save(input, signal, true);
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
      case 'workspace.offline_todo': {
        const id = string(input.id, 36);
        const current = await projects.readSource(id);
        if (current.platform !== 'react') throw new BadRequest('The offline todo starter requires a React project.');
        if (Object.keys(current.files).length) throw new BadRequest('The offline starter requires an empty project.');
        return dispatch('workspace.write_files', { id, revision: current.revision, files: offlineTodoFiles() }, signal);
      }
      default: throw new BadRequest('Unknown tool.');
    }
  }

  async function callFromAgent(tool: unknown, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    signal.throwIfAborted();
    const workspace = scope.workspace;
    const entry = engineToolCatalog(Boolean(workspace)).find((entry) => entry.tool === tool);
    if (!entry) throw new BadRequest('Tool unavailable in this chat.');
    const input = tool === 'workspace.write_files' && args.files !== undefined
      ? { ...args, files: fileEntries(args.files) } : args;
    const error = findCapabilityInputError({ capability: entry.capability, input });
    if (error) throw new BadRequest(error);
    if (tool === 'apps.open') return openApp(args, scope, signal);
    if (tool === 'shell.page_context') return scope.pageContext ?? null;
    if (!workspace) return dispatch(tool, args, signal);
    if (tool === 'workspace.board') {
      if (workspace.snapshot.platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
      try { return expo.linked.board(workspace.id, args.command); }
      catch (error) {
        if (error instanceof InvalidBoardCommand) throw new BadRequest(error.message);
        throw error;
      }
    }
    if (tool === 'workspace.preview_status') {
      const id = workspace.id;
      return { lastBuild: projects.lastBuild(id), ...previewObservation(id, scope.windowId) } satisfies PreviewStatus;
    }
    if (tool === 'workspace.phone_qr') {
      const { id, snapshot: { platform } } = workspace;
      if (platform !== 'expo' && platform !== 'linked') throw new BadRequest('This app does not use Expo.');
      if (args.action === 'stop') {
        await expo.phone.stop(id);
        return { status: 'stopped' };
      }
      const installed = await (platform === 'linked' ? expo.linked.installed() : expo.installed());
      signal.throwIfAborted();
      const status: PhonePreviewStatus = installed ? expo.phone.status(id) : 'sdk-required';
      if (args.action === 'status') return { status };
      scope.onWindowEvent?.({ type: 'show-phone-preview', id });
      return { status: status === 'stopped' ? 'pending' : status, route: livePreviewPath(id) };
    }
    if (tool === 'design.screen.read') return design.readForAgent(workspace.id, args, signal);
    if (typeof tool === 'string' && isDesignTool(tool)) return design.dispatch(tool, workspace.id, args, signal, scope.onWindowEvent, scope.designTurn);
    const scopedInput = { ...input, id: workspace.id, revision: workspace.snapshot.revision };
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
        return { path, content: output.files[path] };
      }
      workspace.snapshot = output;
      return { platform: output.platform, files: Object.keys(output.files) };
    }
    if (tool === 'workspace.write_files' || tool === 'workspace.apply_starter') {
      const output = await dispatch(tool === 'workspace.apply_starter' ? 'workspace.offline_todo' : tool, scopedInput, signal) as WorkspaceSnapshot;
      workspace.snapshot = output;
      if (output.changes.length) workspace.updated = output;
      return { platform: output.platform, files: Object.keys(output.files), built: Boolean(output.preview || output.expoPreviewUrl),
        changed: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.build' || tool === 'workspace.refresh_preview') {
      const view = await dispatch(tool, { id: workspace.id }, signal);
      return { built: Boolean(view.artifact) };
    }
    throw new BadRequest('Tool unavailable in this chat.');
  }

  function registrations(scopeOf: (input: { runId: string }) => AgentToolScope | null, principalId: string): ToolRegistration[] {
    return toolIds.map(catalogEntry).map(({ tool, capability }) => {
      const scoped = (runId: string) => {
        const scope = scopeOf({ runId });
        return scope && availableIn(tool, Boolean(scope.workspace)) ? scope : null;
      };
      return {
        descriptor: { id: tool, description: capability.description, inputSchema: capability.inputSchema,
          readOnly: capability.risk === 'read', requiresConfirmation: needsApproval(isDesignTool(tool) ? [designCapabilities[tool].risk] : effects[tool]),
          timeoutMs: tool.startsWith('workspace.') ? 150_000 : 30_000 },
        policy: { authorize: ({ principal, run }) => principal.id === principalId && scoped(run.id) ? 'allow' : 'deny' },
        handler: async ({ run, input, signal }) => {
          const scope = scoped(run.id);
          if (!scope) throw new BadRequest('Tool unavailable in this chat.');
          scope.onToolActivity?.();
          try {
            return await callFromAgent(tool, object(input), scope, signal);
          } catch (error) {
            if (error instanceof BadRequest) throw new ToolInputError({ message: error.message });
            throw error;
          }
        },
      };
    });
  }

  function openPhonePreview(id: string, signal: AbortSignal, send: (url: string) => void) {
    return expo.phone.open({ id, signal, send, async prepare(signal) {
      const app = await projects.summary(id);
      if (app.platform !== 'expo' && app.platform !== 'linked') throw new BadRequest('This app does not use Expo.');
      const { files } = await projects.readSource(id, signal);
      if (app.platform === 'expo' && !await expo.installed()) throw new ExpoSetupRequired();
      const linked = app.platform === 'linked' ? await expo.linked.phone(id, files) : undefined;
      return { app, files, linked };
    } });
  }

  return { dispatch, design, registrations, openPreviewView: expo.openView, readSource: projects.readSource, openPhonePreview,
    expoInstalled: (platform: 'expo' | 'linked') => platform === 'linked' ? expo.linked.installed() : expo.installed(),
    installApprovedExpo: (platform: 'expo' | 'linked', signal: AbortSignal) =>
      platform === 'linked' ? expo.linked.installApproved(signal) : expo.installApproved(signal),
    watchSource: projects.watchSource, readApp: projects.summary, root: projects.root, close: projects.close };
}
