import type { RevisionToken } from '@jini-ai/vibecoding/core';

export type Files = Record<string, string>;
export type FileWrite = { path: string; content: string };
export const appPlatforms = { react: 'React', expo: 'React Native (Expo)' } as const;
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

export type WorkspaceSnapshot = WorkspaceSource & {
  preview: string | null;
  expoPreviewUrl?: string;
};
export type PreviewArtifact = { key: string } & ({ html: string } | { expoUrl: string });
export type PreviewView = { artifact: PreviewArtifact | null; error?: string; leaseVersion?: number };
export const engineNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'agy' } as const;
export type EngineId = keyof typeof engineNames;
export type EngineSelection = { agentId: EngineId; model?: string; reasoning?: string };
export type AgentReply = { text: string; workspace?: WorkspaceSource; error?: string };
export type AgentInventory = {
  id: EngineId; name: string; available: boolean; authStatus?: 'ok' | 'missing' | 'unknown';
  models?: { id: string; label: string }[];
};
export type Operations = {
  'apps.list': { input: Record<string, never>; output: AppSummary[] };
  'apps.create': { input: { name: string; platform?: AppPlatform }; output: AppSummary };
  'workspace.read': { input: { id: string }; output: Pick<WorkspaceSource, 'files' | 'platform'> };
  'workspace.read_source': { input: { id: string }; output: WorkspaceSource };
  'workspace.save_file': { input: { id: string; path: string; content: string; revision: RevisionToken }; output: WorkspaceSource };
  'workspace.preview': { input: { id: string; viewId?: string }; output: PreviewView };
  'workspace.preview_shown': { input: { id: string; viewId: string; leaseVersion: number }; output: object };
  'workspace.write_files': { input: { id: string; files: Files | FileWrite[]; revision: RevisionToken; platform?: AppPlatform }; output: WorkspaceSnapshot };
  'workspace.build': { input: { id: string }; output: PreviewView };
  'workspace.refresh_preview': { input: { id: string }; output: PreviewView };
  'workspace.offline_todo': { input: { id: string }; output: WorkspaceSnapshot };
  'agent.inventory': { input: { rescan?: boolean }; output: AgentInventory[] };
  'agent.reply': { input: { id?: string; selection: EngineSelection; prompt: string; threadId?: string; message?: string; previousReplyId?: string; replyId?: string }; output: AgentReply };
};
export type Invoke = <K extends keyof Operations>(
  tool: K, input: Operations[K]['input'], signal?: AbortSignal,
) => Promise<Operations[K]['output']>;
