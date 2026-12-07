import type { AdminTrashPageDto, AdminTrashPurgeReportDto, AdminTrashRestoreReportDto } from '@jini-ai/core/contracts/site/cms-trash';
import type { ReversibleChange } from './reverse-changes.ts';
import type { DesignOperations } from './design.ts';
import type { ChatMessage } from '@jini-ai/chat/core';
import type { ChatConversation } from '@jini-ai/chat/store';
import type { RevisionToken } from '@jini-ai/vibecoding/core';
import type { Board } from '../../../../examples/linked-task-list/packages/core/types.ts';
import type { PageContext } from './shell-pages.ts';
import type { AppearanceSettings, AppearanceState } from './appearance.ts';
import type { PackageManifest } from './theme-package.ts';
/** A design-system package as the browser sends it: font bytes are base64, keyed by their manifest path. */
export type ThemePackageUpload = { manifest: unknown; css: string; fonts: Record<string, string> };

export type Files = Record<string, string>;
export type FileWrite = { path: string; content: string };
export const appPlatforms = { react: 'React', expo: 'React Native (Expo)', linked: 'Web + Expo' } as const;
const sourcePath = /^(?:src\/|apps\/(?:web|mobile)\/src\/|packages\/core\/)(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:jsx?|tsx?|css|json)$/;
export function isEditableSourcePath(path: string) {
  return path.length <= 150 && sourcePath.test(path)
    && !path.split('/').some((segment) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment));
}

export type AppPlatform = keyof typeof appPlatforms;
export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform };
export const appIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export type WorkspaceSource = {
  files: Files;
  platform: AppPlatform;
  revision: RevisionToken;
  changes: { path: string; before: string | null; after: string | null }[];
};

/** Compare bounded project snapshots, including native creates, edits and removals. */
export function changedFiles(before: Files, after: Files): WorkspaceSource['changes'] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((path) =>
    before[path] === after[path] ? [] : [{ path, before: before[path] ?? null, after: after[path] ?? null }]);
}

export type WorkspaceTurn = {
  turnId: string; at: string; changes: (ReversibleChange & { interleaved?: true; unverified?: true })[];
  undone?: boolean; untrackedNativeEdit?: true; version?: 2;
};
export type WorkspaceUndo = {
  conflicts: string[]; needsDelete: string[]; workspace?: WorkspaceSource;
  confirmationRequired?: string[]; confirmationToken?: string;
};
export const unverifiedUndoTitle = 'Undo unverified changes?';
export const unverifiedUndoDescription = 'These files will go back to how they were before the AI turn. Any save you made to them during the turn will be lost. Files created during the turn are kept.';

export type WorkspaceSnapshot = WorkspaceSource & {
  preview: string | null;
  expoPreviewUrl?: string;
  webPreviewUrl?: string;
};
export type PreviewArtifact = { key: string; revision: string } & ({ html: string } | { expoUrl: string; webUrl?: string; nativeCommand?: string });
export type PreviewRuntimeReport = { kind: 'error' | 'unhandledrejection'; message: string };
// A rejected build-gated edit never receives a committed revision.
export type PreviewBuildStatus = { revision: string | null; ok: boolean; error?: string };
export type PreviewObservation = { shownRevision: string | null; runtimeErrors: PreviewRuntimeReport[]; observed: boolean };
export type PreviewStatus = PreviewObservation & { lastBuild: PreviewBuildStatus | null };
export type PreviewView = { artifact: PreviewArtifact | null; error?: string; needsExpoSdk?: true; leaseVersion?: number };
export const engineNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' } as const;
export type EngineId = keyof typeof engineNames;
export type EngineSelection = { agentId: EngineId; model?: string; reasoning?: string };
export const phonePreviewOperation = 'workspace.phone_preview';
export type WindowEvent = { type: 'navigate'; route: string; actor?: 'agent' }
  | { type: 'history'; direction: 'back' | 'forward'; actor: 'agent' }
  | { type: 'confirmation'; token: string; html?: string };
export type PhonePreviewStatus = 'pending' | 'ready' | 'stopped' | 'sdk-required';
export type AgentReply = { text: string; workspace?: WorkspaceSource; app?: AppSummary; error?: string };
export type AgentInventory = {
  id: EngineId; name: string; available: boolean; authStatus?: 'ok' | 'missing' | 'unknown';
  needsSetup?: true;
  models?: { id: string; label: string }[];
};
export type SecretMetadata = { id: string; name: string; appId?: string };
export type Operations = DesignOperations & {
  'apps.delete': { input: { id: string }; output: object };
  'appearance.get': { input: Record<string, never>; output: AppearanceState };
  'appearance.set': { input: Partial<Omit<AppearanceSettings, 'accent'>> & { accent?: string | null }; output: AppearanceState };
  'appearance.migrate_mode': { input: { mode: AppearanceSettings['mode'] }; output: AppearanceState };
  'appearance.import': { input: { name?: string; css: string } | { package: ThemePackageUpload }; output: AppearanceState };
  'appearance.fonts': { input: { id: string }; output: { fonts: { family: string; weight: string; style: 'normal' | 'italic'; data: string }[] } };
  'appearance.export': { input: Record<string, never>; output: { manifest: PackageManifest; css: string } };
  'appearance.remove': { input: { id: string }; output: AppearanceState };
  'secrets.list': { input: Record<string, never>; output: SecretMetadata[] };
  'secrets.save': { input: { id?: string; name?: string; appId?: string; value: string }; output: SecretMetadata };
  'secrets.delete': { input: { id: string }; output: object };
  'trash.list': { input: { cursor?: string }; output: AdminTrashPageDto };
  'trash.restore': { input: { items: { entityType: string; entityId: string }[] }; output: AdminTrashRestoreReportDto };
  'trash.purge': { input: { ids: string[] }; output: AdminTrashPurgeReportDto };
  'apps.list': { input: Record<string, never>; output: AppSummary[] };
  'apps.rename': { input: { id: string; name: string }; output: AppSummary };
  'chat.list': { input: { appId?: string }; output: ChatConversation[] };
  'chat.create': { input: { appId?: string }; output: ChatConversation };
  'chat.messages': { input: { appId?: string; id: string }; output: ChatMessage[] };
  'chat.rename': { input: { appId?: string; id: string; title: string }; output: object };
  'chat.delete': { input: { appId?: string; id: string }; output: object };
  'chat.save': { input: { appId?: string; id: string; message: ChatMessage }; output: object };
  'chat.import': { input: { appId?: string; id?: string; messages: ChatMessage[] }; output: object };
  'folders.probe': { input: Record<string, never>; output: object };
  'folders.pick': { input: Record<string, never>; output: { path: string | null } };
  'folders.validate': { input: { path: string }; output: { path: string } };
  'apps.create': { input: { name: string; platform?: AppPlatform }; output: AppSummary };
  'workspace.read': { input: { id: string }; output: Pick<WorkspaceSource, 'files' | 'platform'> };
  'workspace.turns': { input: { id: string }; output: WorkspaceTurn[] };
  'workspace.undo_turn': {
    input: { id: string; turnId: string } & (
      { confirmationToken?: string; decision?: never } | { confirmationToken: string; decision: 'cancel' }
    );
    output: WorkspaceUndo;
  };
  'workspace.confirmation_answer': { input: { windowId: string; token: string; decision: 'approve' | 'deny' }; output: object };
  'workspace.read_source': { input: { id: string }; output: WorkspaceSource };
  'workspace.board': { input: { id: string }; output: Board };
  'workspace.save_file': { input: { id: string; path: string; content: string; revision: RevisionToken }; output: WorkspaceSource };
  'workspace.preview': { input: { id: string; viewId?: string }; output: PreviewView };
  'workspace.preview_shown': { input: { id: string; viewId: string; leaseVersion: number; visible?: boolean }; output: object };
  'workspace.preview_errors': { input: { id: string; viewId: string; leaseVersion: number; revision: string; report: PreviewRuntimeReport }; output: object };
  'workspace.expo_offer': { input: { id: string }; output: { html?: string } };
  'agent.agy_setup_offer': { input: object; output: { token?: string } };
  'agent.agy_setup_answer': { input: { token: string; decision: 'approve' | 'cancel' }; output: object };
  'workspace.expo_answer': { input: { id: string; token: string; decision: 'download' | 'cancel' }; output: object };
  'workspace.write_files': { input: { id: string; files: Files | FileWrite[]; revision: RevisionToken; platform?: AppPlatform }; output: WorkspaceSnapshot };
  'workspace.build': { input: { id: string }; output: PreviewView };
  'workspace.refresh_preview': { input: { id: string }; output: PreviewView };
  'workspace.offline_todo': { input: { id: string }; output: WorkspaceSnapshot };
  'agent.inventory': { input: { rescan?: boolean }; output: AgentInventory[] };
  'agent.reply': { input: { id?: string; selection: EngineSelection; prompt: string; threadId?: string; message?: string; previousReplyId?: string; replyId?: string; preferSubagents?: boolean; folders?: string[]; windowId?: string; windowEvents?: true; pageContext?: PageContext }; output: AgentReply };
};
export type Invoke = <K extends keyof Operations>(
  tool: K, input: Operations[K]['input'], signal?: AbortSignal,
) => Promise<Operations[K]['output']>;
