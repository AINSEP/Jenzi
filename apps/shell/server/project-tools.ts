import { randomBytes } from 'node:crypto';
import { createSecrets } from './secrets.ts';
import { createAppearance } from './appearance.ts';
import { createTrash } from './trash.ts';
import { createDesignTools, designCapabilities, type DesignTurn } from './design/tools.ts';
import { packagePin, packageRegistry } from './dependencies.ts';
import { designId } from './design/store.ts';
import { ToolInputError, ToolInputNormalizationError, type ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError, type CapabilityDef, type CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import { DEFAULT_CONFIRMATION_TTL_MS } from '@jini-ai/ui/mcp-ui/surfaces';
import { appIdPattern, appPlatforms, unverifiedUndoTitle, unverifiedUndoDescription, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../src/shared/contracts.ts';
import { designPath, type OpenBoard } from '../src/shared/design.ts';
import { pagePaths, workbenchTab, workbenchTabId, workspaceLandingPath, workspacePhonePath, type PageContext } from '../src/shared/shell-pages.ts';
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

/** Jenzi-wide pages shell.open_page can reach; each is a key of pagePaths. */
const openablePages = ['settings', 'appearance', 'secrets', 'trash', 'plugins', 'integrations'] as const satisfies readonly (keyof typeof pagePaths)[];
const platformInput = { type: 'string', enum: Object.keys(appPlatforms) } as const;
const filesInput = {
  type: 'array',
  description: 'Complete source files. Each entry has a project source path and its full text content.',
  minItems: 1,
  maxItems: maxProjectFiles,
  items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } },
    required: ['path', 'content'], additionalProperties: false },
} as const;
const pathsInput = { type: 'array', minItems: 1, maxItems: maxProjectFiles, items: { type: 'string' } } as const;
const trashTargets = { type: 'array', items: { type: 'object', properties: { entityType: { type: 'string' },
  entityId: { type: 'string' } }, required: ['entityType', 'entityId'], additionalProperties: false } } as const;
const trashIds = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 500 } as const;
const capabilities = {
  ...designCapabilities,
  'apps.list': { description: 'List existing Jenzi apps with their IDs, names and platforms.', risk: 'read', properties: {} },
  'apps.open': { description: 'Finish by opening the result in the calling Jenzi window. Use appId and tab (Code, Diff, Preview, Design, Phone, or Secrets). Secrets opens the app tab’s Secrets page, scoped to that app. Use file with Code or boardId and screenId with Design. Returns the validated route and selection and queues one landing for the end of the turn. Without a caller window it only returns the destination.',
    risk: 'write', properties: {
      appId: { type: 'string' }, id: { type: 'string', description: 'Legacy alias for appId.' },
      page: { type: 'string', enum: ['workspace', 'design', 'secrets'] },
      tab: { type: 'string' }, file: { type: 'string' }, boardId: { type: 'string' }, screenId: { type: 'string' },
    } },
  'shell.page_context': { description: 'Read where the user was at the start of this turn in the calling window: route, page, app ID, tab and selected file, or Design board/screen. Does not navigate.', risk: 'read', properties: {} },
  'shell.open_page': { description: 'Open Settings, Appearance, Secrets, Trash, Plugins or Integrations in the calling Jenzi window after the turn.', risk: 'write',
    properties: { page: { type: 'string', enum: [...openablePages] } }, required: ['page'] },
  'appearance.get': { description: 'Read Jenzi’s look: the design system, color mode, font and accent colour, plus the available design systems.', risk: 'read', properties: {} },
  'appearance.set': { description: 'Change Jenzi’s look for this install. Pass any of: theme (a design system ID from appearance.get, such as glide, mono or classic), mode (light, dark or system), font (theme, inter-tight, geist, manrope or dm-sans), accent (#rrggbb, or an empty string for the design system’s own). Open shell windows on the same browser profile refresh when the chat turn ends.',
    risk: 'write', properties: { theme: { type: 'string' }, mode: { type: 'string', enum: ['light', 'dark', 'system'] },
      font: { type: 'string', enum: ['theme', 'inter-tight', 'geist', 'manrope', 'dm-sans'] }, accent: { type: 'string', description: '#rrggbb, or an empty string for the design system’s own accent.' } } },
  'appearance.export': { description: 'Export the active design system as { manifest, css, fonts }, with the owner’s font and accent picks baked into the CSS. The fonts object contains the listed WOFF2 files as base64, keyed by path. If the bridge pages the result, read every page with read_tool_result. Pass the complete package unchanged to appearance.import on another install.', risk: 'read', properties: {} },
  'appearance.import': { description: 'Import and activate a design system for this install. Pass package with the { manifest, css, fonts } returned by appearance.export, or pass css with an optional name to layer token-only CSS on the active built-in base. Package limits are 16 KB manifest, 32 KB CSS, and up to 8 WOFF2 files (300 KB decoded total). Choose a new name if it is already installed.', risk: 'write',
    properties: { package: { type: 'object', properties: {
      manifest: { type: 'object' }, css: { type: 'string' }, fonts: { type: 'object', description: 'Base64 WOFF2 data keyed by paths listed in the manifest.' },
    }, required: ['manifest', 'css'], additionalProperties: false }, css: { type: 'string' }, name: { type: 'string' } } },
  'shell.back': { description: 'Go back one page in the calling Jenzi window after the turn. Never leaves Jenzi.', risk: 'write', properties: {} },
  'shell.forward': { description: 'Go forward one page in the calling Jenzi window after the turn.', risk: 'write', properties: {} },
  'apps.delete': { description: 'Move a Jenzi app to Trash. This can be undone.', risk: 'write',
    properties: { id: { type: 'string' } }, required: ['id'] },
  'secrets.list': { description: 'List global secret metadata and, in a project chat, that project’s secret metadata. Values are never returned.', risk: 'read', properties: {} },
  'secrets.delete': { description: 'Ask the owner to approve removing a stored secret. Provide its ID, never the value.', risk: 'write',
    properties: { id: { type: 'string' } }, required: ['id'] },
  'trash.list': { description: 'List apps, Design boards and screens in Trash and their item IDs.', risk: 'read',
    properties: { cursor: { type: 'string' } } },
  'trash.restore': { description: 'Restore items using their entityType and entityId from trash.list.', risk: 'write',
    properties: { items: trashTargets }, required: ['items'] },
  'trash.purge': { description: 'Ask the owner to approve permanently deleting items from Trash. Pass the Trash row IDs from trash.list.', risk: 'write',
    properties: { ids: trashIds }, required: ['ids'] },
  'apps.create': { description: 'Create a Jenzi project. Use react for browser, expo for mobile, or linked for the paired Web + Expo task template.', risk: 'write', properties: { name: { type: 'string' }, platform: platformInput }, required: ['name'] },
  'workspace.rename_app': { description: 'Rename the current Jenzi app. This updates its displayed name without moving or rebuilding the project.', risk: 'write', properties: { name: { type: 'string' } }, required: ['name'] },
  'workspace.read': { description: 'List the current project files. Pass a path to read that file.', risk: 'read', properties: { path: { type: 'string' } } },
  'workspace.write_files': { description: 'Save full source files as one revision. For linked apps, use apps/web/src, apps/mobile/src, and packages/core. Send files as an array of {path, content}. Existing callers may also send a path-to-content object. In an empty workspace, platform selects react or expo. React needs src/main.jsx. Expo needs a default component in src/App.tsx and logic in src/hooks.ts. The build must pass before saving.', risk: 'write', properties: { files: filesInput, platform: platformInput }, required: ['files'] },
  'workspace.turns': { description: 'List up to ten recent AI turns with source changes, newest first, to find a turnId for undo.', risk: 'read', properties: {} },
  'workspace.undo_turn': { description: 'Restore source edited in a recent AI turn in one build-gated revision. Requires owner confirmation for unverified edits. Reports conflicts without writing anything and returns created paths as needsDelete. After a successful undo, use apps.open with tab Diff to show the result unless the owner asks to stay.', risk: 'write', properties: { turnId: { type: 'string' } }, required: ['turnId'] },
  'workspace.delete_files': { description: 'Delete specific editable source paths in one build-gated revision, only after owner approval. Use after undo only if the owner wants the created files removed.', risk: 'write', properties: { paths: pathsInput }, required: ['paths'] },
  'workspace.add_package': { description: 'Request owner approval to download one exact npm package for this React app’s Preview. Pass a registry package name and exact semver version. Does not edit app source. Expo and linked apps are not yet supported.',
    risk: 'write', properties: { name: { type: 'string' }, version: { type: 'string' } }, required: ['name', 'version'] },
  'workspace.apply_starter': { description: 'Apply the offline todo starter to an empty React workspace.', risk: 'write',
    properties: { starter: { type: 'string', enum: ['offline-todo'] } }, required: ['starter'] },
  'workspace.board': { description: 'Read the linked sample app’s task data, or update it with a command such as {type:"theme",id:"pastel"}, {type:"add",title:"Task"}, or {type:"toggle",id:"task-id"}. Does not edit source.',
    risk: 'write', properties: { command: { type: 'object' } } },
  'workspace.phone_qr': { description: 'Get the route and status of the current Expo or linked app’s phone preview panel (show), check its status, or stop its LAN session. Does not navigate. Use apps.open with tab Phone to show the panel. Only the owner can start sharing.',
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
  'shell.open_page': ['write'], 'shell.back': ['write'], 'shell.forward': ['write'], 'apps.delete': ['write'],
  'appearance.get': ['read'], 'appearance.set': ['write'], 'appearance.export': ['read'], 'appearance.import': ['write'],
  'secrets.list': ['read'], 'secrets.delete': ['delete'], 'trash.list': ['read'], 'trash.restore': ['write'], 'trash.purge': ['delete'],
  'workspace.add_package': ['download'], 'workspace.turns': ['read'], 'workspace.undo_turn': ['write'], 'workspace.delete_files': ['delete'],
  'apps.list': ['read'], 'apps.open': ['write'], 'shell.page_context': ['read'], 'apps.create': ['write'], 'workspace.apply_starter': ['write'], 'workspace.rename_app': ['write'], 'workspace.read': ['read'], 'workspace.write_files': ['write'],
  'workspace.board': ['write'], 'workspace.phone_qr': ['write'], 'workspace.preview_status': ['read'], 'workspace.build': ['write'], 'workspace.refresh_preview': ['write'],
};

const isDesignTool = (tool: string): tool is DesignTool => Object.hasOwn(designCapabilities, tool);
const workspaceTool = (tool: string) => tool.startsWith('workspace.') || isDesignTool(tool);
const availableIn = (tool: string, workspace: boolean) => tool === 'apps.open' || tool.startsWith('shell.') || tool.startsWith('appearance.') || tool.startsWith('secrets.') || tool.startsWith('trash.') || workspace === workspaceTool(tool);
const toolIds = Object.keys(capabilities) as ProjectTool[];

function catalogEntry(tool: ProjectTool) {
  const { description, risk, ...schema } = capabilities[tool];
  const capability: CapabilityDef = { id: tool.replace('.', '_'), description, risk, surface: 'server',
    inputSchema: { type: 'object', additionalProperties: false, ...schema } };
  return { tool, capability };
}
export const engineToolCatalog = (workspace: boolean) => toolIds.filter(tool => availableIn(tool, workspace)).map(catalogEntry);

export type WorkspaceScope = { id: string; snapshot: WorkspaceSource; updated?: WorkspaceSource; turnId?: string; renamedApp?: AppSummary };
type Confirmation = { title: string; description: string; details: { label: string; value: string }[] };
export type AgentToolScope = { ainsep?: ReturnType<typeof import('./ainsep-tools.ts').ainsepRun>; workspace?: WorkspaceScope; designTurn?: DesignTurn; onConfirm?: (card: Confirmation) => Promise<'confirm' | 'deny'>; cwd?: string; resumeSessionId?: string | null; onToolActivity?: () => void; onLanding?: (event: Extract<WindowEvent, { type: 'navigate' | 'history' }>) => void; windowId?: string; pageContext?: PageContext | null; userMessage?: string; replyLength?: 'short' | 'detailed'; preferSubagents?: boolean; folders?: string[] };

/** Honor direct stay-put instructions even if the model still calls apps.open. */
function asksToStay(message: string) {
  const request = message.replace(/[’‘]/g, "'").replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`/g, ' ');
  return /\b(?:do not|don't|never|without)\s+(?:navigate(?: away)?|switch(?:ing)? (?:tabs|pages|views|windows)|(?:leave|change) (?:this|the current) (?:tab|page|view|screen|window)|move me)\b/i.test(request)
    || /(?<!do not )(?<!don't )(?<!never )\b(?:stay|remain)\s+(?:right\s+)?(?:here|(?:on|in)\s+(?:(?:this|the current|my current)\s+(?:tab|page|view|screen|window)|Code|Diff|Preview|Design|Board))\b/i.test(request)
    || /\b(?:keep me here|keep (?:this|the current) (?:tab|page|view|screen|window) (?:open|selected))\b/i.test(request);
}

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
  const undoOffers = new Map<string, { id: string; turnId: string; paths: string[]; expiresAt: number }>();
  const design = createDesignTools(dataDir);
  const secrets = createSecrets(dataDir, projects.list);
  const appearance = createAppearance(dataDir);
  const trash = createTrash(dataDir, projects, design, secrets.clearProject);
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
    const namedPage = tabName === 'design' ? 'design' : tabName === 'secrets' ? 'secrets' : tab ? 'workspace' : undefined;
    if (tabName !== undefined && !namedPage) throw new BadRequest('Choose Code, Diff, Preview, Design, Phone, or Secrets.');
    if (tabName === 'phone' && app.platform === 'react') throw new BadRequest('This app does not use Expo.');
    const page = args.page ?? namedPage ?? (args.boardId !== undefined || args.screenId !== undefined ? 'design' : 'workspace');
    if (page !== 'workspace' && page !== 'design' && page !== 'secrets') throw new BadRequest('Choose Workspace, Design, or Secrets.');
    if (namedPage && namedPage !== page) throw new BadRequest('The page and tab must match.');
    if ((args.boardId !== undefined || args.screenId !== undefined) && page !== 'design'
      || args.file !== undefined && (page !== 'workspace' || tab && tab !== 'Code')) {
      throw new BadRequest('Choose a selection that belongs to the destination page.');
    }
    let destination: PageContext;
    let item = app.name;
    if (page === 'secrets') {
      destination = { page, route: `${pagePaths.secrets}?app=${encodeURIComponent(id)}`, appId: id };
    } else if (page === 'design') {
      const boardId = args.boardId === undefined ? undefined : designId(args.boardId, 'board');
      const screenId = args.screenId === undefined ? undefined : designId(args.screenId, 'screen');
      if (screenId && !boardId) throw new BadRequest('Provide the Design board ID for this screen.');
      const board = boardId ? await design.dispatch('design.board.open', id, { boardId }, signal) as OpenBoard : undefined;
      const screen = screenId ? board?.screens.find(screen => screen.id === screenId) : undefined;
      if (screenId && !screen) throw new BadRequest('Design screen not found on this board.');
      destination = { page, route: designPath(id, boardId, screenId), appId: id, boardId, screenId,
        selection: screenId ? { type: 'screen', id: screenId } : boardId ? { type: 'board', id: boardId } : undefined };
      item = screen?.title ?? board?.title ?? item;
    } else {
      const file = args.file === undefined ? undefined : string(args.file, 150);
      if (file !== undefined && !Object.hasOwn((await projects.readSource(id, signal)).files, file)) throw new BadRequest('File not found in this project.');
      const landingTab = tab ?? (file ? 'Code' : undefined);
      destination = { page: 'workspace', route: tabName === 'phone' ? workspacePhonePath(id) : workspaceLandingPath(id, landingTab, file), appId: id,
        tab: landingTab && workbenchTabId(landingTab), file, selection: file ? { type: 'file', id: file } : undefined };
      item = file ?? item;
    }
    signal.throwIfAborted();
    const legacy = Object.keys(args).length === 1 && args.id !== undefined;
    const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
    if (queued) scope.onLanding?.({ type: 'navigate', route: destination.route, ...(legacy ? {} : { actor: 'agent' }) });
    return legacy ? { app, route: destination.route } : { app, ...destination, item, queued };
  }

  async function save(input: Record<string, unknown>, signal: AbortSignal, editorSave = false, turnId?: string) {
    const id = string(input.id, 36);
    const patch = sourceFiles(editorSave ? [{ path: input.path, content: input.content }] : fileEntries(input.files));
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

  function dispatch<K extends keyof Operations>(tool: K, input: Operations[K]['input'], signal: AbortSignal): Promise<Operations[K]['output']>;
  function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (typeof tool === 'string' && tool.startsWith('design.')) return design.dispatch(tool, designId(input.id, 'app'), input, signal);
    switch (tool) {
      case 'apps.list': return projects.list();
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
      case 'workspace.offline_todo': return applyStarter(string(input.id, 36), signal);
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
    if (tool === 'shell.open_page' || tool === 'shell.back' || tool === 'shell.forward') {
      const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
      if (tool === 'shell.open_page') {
        const page = args.page as typeof openablePages[number];
        const route = pagePaths[page];
        if (queued) scope.onLanding?.({ type: 'navigate', route, actor: 'agent' });
        return { route, page, queued };
      }
      const direction = tool === 'shell.back' ? 'back' : 'forward';
      if (queued) scope.onLanding?.({ type: 'history', direction, actor: 'agent' });
      return { direction, queued };
    }
    if (tool === 'apps.delete') return trash.moveApp(args.id, 'agent', signal);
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
    if (tool === 'secrets.delete' || tool === 'trash.list' || tool === 'trash.restore' || tool === 'trash.purge')
      return dispatch(tool, args, signal);
    if (!workspace) return dispatch(tool, args, signal);
    if (tool === 'workspace.board') {
      if ((await findApp(workspace.id)).platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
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
      return { status: status === 'stopped' ? 'pending' : status, route: workspacePhonePath(id) };
    }
    if (tool === 'design.screen.read') return design.readForAgent(workspace.id, args, signal);
    if (typeof tool === 'string' && isDesignTool(tool)) return design.dispatch(tool, workspace.id, args, signal, scope.designTurn);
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
    if (tool === 'workspace.turns') {
      return (await projects.listTurns(workspace.id)).map(({ changes, ...turn }) => ({
        ...turn, changes: changes.map(({ path, interleaved, unverified }) => ({ path, interleaved, unverified })),
      }));
    }
    if (tool === 'workspace.undo_turn') {
      const turnId = designId(args.turnId, 'turn');
      let result = await projects.undoTurn(workspace.id, turnId, signal, workspace.turnId);
      if (result.confirmationRequired) {
        const paths = result.confirmationRequired;
        if (!scope.onConfirm || await scope.onConfirm({ title: unverifiedUndoTitle, description: unverifiedUndoDescription,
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
    if (tool === 'workspace.add_package') return projects.addPackage(workspace.id, packagePin(args), packageRegistry(registry), signal);
    if (tool === 'workspace.delete_files') {
      const output = await projects.update({ id: workspace.id, expectedRevision: workspace.snapshot.revision,
        deletePaths: deletionPaths(args.paths), signal, turnId: workspace.turnId });
      workspace.snapshot = workspace.updated = output;
      return { revision: output.revision, deleted: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.write_files' || tool === 'workspace.apply_starter') {
      const output = tool === 'workspace.apply_starter' ? await applyStarter(workspace.id, signal, workspace.turnId)
        : await save(scopedInput, signal, false, workspace.turnId);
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

  function deletionPaths(value: unknown) {
    if (!Array.isArray(value) || !value.length || value.length > maxProjectFiles
      || value.some(path => typeof path !== 'string' || !isSourcePath(path)) || new Set(value).size !== value.length) {
      throw new ToolInputNormalizationError({ message: 'Provide distinct editable source paths to delete.' });
    }
    return value as string[];
  }

  async function confirmation(tool: string, args: unknown, signal: AbortSignal): Promise<Confirmation | undefined> {
    if (tool === 'secrets.delete') {
      const id = designId(object(args).id, 'secret');
      const row = (await secrets.list()).find(item => item.id === id);
      if (!row) return;
      return { title: 'Delete this secret?', description: 'The saved credential will be removed. Its value is not shown.',
        details: [{ label: 'Secret', value: row.name }, { label: 'Scope', value: row.appId ?? 'Jenzi' }] };
    }
    if (tool === 'trash.purge') return { title: 'Delete these items permanently?',
      description: 'The selected items cannot be restored after this action.', details: await trash.describe(object(args).ids, signal) };
    if (tool === 'workspace.add_package') {
      const { name, version } = packagePin(object(args));
      return { title: 'Download this React Preview package?',
        description: 'npm may download dependencies. Installation scripts are disabled and app source is not changed.',
        details: [{ label: 'Package', value: name + '@' + version }, { label: 'Registry', value: packageRegistry(registry) }] };
    }
    if (tool !== 'workspace.delete_files') return;
    return { title: 'Delete these source files?', description: 'Jenzi checks the build before saving this deletion.',
      details: deletionPaths(object(args).paths).map(path => ({ label: 'File', value: path })) };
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
        policy: { async authorize({ principal, run, input }) {
          const scope = scoped(run.id);
          if (principal.id !== principalId || !scope) return 'deny';
          if (tool === 'workspace.delete_files') deletionPaths(object(input).paths);
          if (tool === 'workspace.add_package') {
            packagePin(object(input));
            packageRegistry(registry);
            if (!scope.workspace || (await projects.summary(scope.workspace.id)).platform !== 'react') {
              throw new ToolInputNormalizationError({ message: 'Preview packages are not yet supported for Expo or linked apps.' });
            }
          }
          return 'allow';
        } },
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

  return { dispatch, design, registrations, confirmation, beginTurn: projects.beginTurn, finishTurn: projects.finishTurn, openPreviewView: expo.openView, readSource: projects.readSource, openPhonePreview,
    expoInstalled: (platform: 'expo' | 'linked') => platform === 'linked' ? expo.linked.installed() : expo.installed(),
    installApprovedExpo: (platform: 'expo' | 'linked', signal: AbortSignal) =>
      platform === 'linked' ? expo.linked.installApproved(signal) : expo.installApproved(signal),
    watchSource: projects.watchSource, readApp: projects.summary, root: projects.root, close: projects.close };
}
