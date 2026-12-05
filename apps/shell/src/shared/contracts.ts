import type { RevisionToken } from '@jini-ai/vibecoding/core';

export type Files = Record<string, string>;
export type FileWrite = { path: string; content: string };
export const appPlatforms = { react: 'React', expo: 'React Native (Expo)' } as const;
export type AppPlatform = keyof typeof appPlatforms;
export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform };
export type WorkspaceSnapshot = {
  files: Files;
  platform: AppPlatform;
  revision: RevisionToken;
  preview: string | null;
  expoPreviewUrl?: string;
  previewError?: string;
  changes: { path: string; before: string | null; after: string }[];
};
export const engineNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'agy' } as const;
export type EngineId = keyof typeof engineNames;
export type EngineSelection = { agentId: EngineId; model?: string; reasoning?: string };
export type AgentReply = { text: string; workspace?: WorkspaceSnapshot; error?: string };
export type AgentInventory = {
  id: EngineId; name: string; available: boolean; authStatus?: 'ok' | 'missing' | 'unknown';
  models?: { id: string; label: string }[];
};
export type Operations = {
  'apps.list': { input: Record<string, never>; output: AppSummary[] };
  'apps.create': { input: { name: string; platform?: AppPlatform }; output: AppSummary };
  'workspace.read': { input: { id: string }; output: WorkspaceSnapshot };
  'workspace.write_files': { input: { id: string; files: Files | FileWrite[]; revision: RevisionToken; platform?: AppPlatform }; output: WorkspaceSnapshot };
  'workspace.build': { input: { id: string }; output: WorkspaceSnapshot };
  'workspace.refresh_preview': { input: { id: string }; output: WorkspaceSnapshot };
  'workspace.offline_todo': { input: { id: string }; output: WorkspaceSnapshot };
  'agent.inventory': { input: { rescan?: boolean }; output: AgentInventory[] };
  'agent.reply': { input: { id?: string; selection: EngineSelection; prompt: string }; output: AgentReply };
};
export type Invoke = <K extends keyof Operations>(
  tool: K, input: Operations[K]['input'], signal?: AbortSignal,
) => Promise<Operations[K]['output']>;
