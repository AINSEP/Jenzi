import type { ChatMessage } from '@jini-ai/chat/core';
import type { ChatConversation } from '@jini-ai/chat/store';

export const engineNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' } as const;
export type EngineId = keyof typeof engineNames;
/** OpenCode is admitted only by the isolated eval profile, with this exact model and no fallback. */
export const opencodeEngineId = 'opencode' satisfies EngineId;
export const opencodeEvalModel = 'subq/subq-savant-1.4';
/** The one checked-in OpenCode case. Arbitrary or multi-turn files are refused. */
export const opencodeEvalCase = { scenario: 'web-react', id: 'react-todo' } as const;
/** The launcher's disposable profile prefix; keep `mkdtemp` and admission in sync. */
export const evalProfilePrefix = 'jenzi-eval-';
export type EngineSelection = { agentId: EngineId; model?: string; reasoning?: string };
export type PreviewRepairIntent = { viewId: string; offer: string };
export type WindowEvent = { type: 'terminal'; appId: string; action: 'open' | 'close' | 'interrupt' }
  | { type: 'execution-settings' }
  | { type: 'local-access'; mode: 'open' | 'locked' }
  | { type: 'navigate'; route: string; actor?: 'agent' }
  | { type: 'history'; direction: 'back' | 'forward'; actor: 'agent' }
  | { type: 'confirmation'; token: string; html?: string };
export type AgentInventory = {
  id: EngineId; name: string; available: boolean; authStatus?: 'ok' | 'missing' | 'unknown';
  needsSetup?: true;
  models?: { id: string; label: string }[];
};
/** One chat from the Dashboard or any app, newest first; appId is null for the Dashboard's own chats. */
export type RecentChat = { id: string; appId: string | null; title: string | null; updatedAt: number; running: boolean };
export type ChatOperations = {
  'chat.list': { input: { appId?: string }; output: ChatConversation[] };
  'chat.recent': { input: { limit?: number }; output: RecentChat[] };
  'chat.create': { input: { appId?: string }; output: ChatConversation };
  'chat.messages': { input: { appId?: string; id: string }; output: ChatMessage[] };
  'chat.rename': { input: { appId?: string; id: string; title: string }; output: object };
  'chat.delete': { input: { appId?: string; id: string }; output: object };
  'chat.save': { input: { appId?: string; id: string; message: ChatMessage }; output: object };
  'chat.import': { input: { appId?: string; id?: string; messages: ChatMessage[] }; output: object };
  'folders.probe': { input: Record<string, never>; output: { available: boolean } };
  'folders.pick': { input: Record<string, never>; output: { path: string | null } };
  'folders.validate': { input: { path: string }; output: { path: string } };
  'workspace.confirmation_answer': { input: { windowId: string; token: string; decision: 'approve' | 'deny' }; output: object };
  'agent.agy_setup_offer': { input: object; output: { token?: string } };
  'agent.agy_setup_answer': { input: { token: string; decision: 'approve' | 'cancel' }; output: object };
  'agent.inventory': { input: { rescan?: boolean }; output: AgentInventory[] };
};
export type ChatInvoke = <K extends keyof ChatOperations>(
  tool: K, input: ChatOperations[K]['input'], signal?: AbortSignal,
) => Promise<ChatOperations[K]['output']>;
