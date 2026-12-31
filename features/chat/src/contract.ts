import type { ChatMessage } from '@jini-ai/chat/core';
import type { ChatConversation } from '@jini-ai/chat/store';
import type { NativeCapabilities, RuntimeAgentDef, RuntimeModelOption } from '@jini-ai/core/contracts/agents';
import type { ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';

export type EngineId = RuntimeAgentDef['id'];
/** Status codes that saved replies may still carry from when replies and history had a length limit. */
export const replyCutCode = 'jenzi_reply_cut';
export const historyOmittedCode = 'jenzi_history_omitted';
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
  | { type: 'apps-purged'; appIds: readonly string[] }
  | { type: 'local-access'; mode: 'open' | 'locked' }
  | { type: 'navigate'; route: string; actor?: 'agent'; originAppId?: string | null }
  | { type: 'app-link'; route: string; label: string; threadId: string; replyId: string }
  | { type: 'history'; direction: 'back' | 'forward'; actor: 'agent'; originAppId?: string | null }
  | { type: 'confirmation'; token: string; replyId?: string; html?: string;
    card?: Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure' | 'danger'> };
export type AgentInventory = Pick<RuntimeAgentDef, 'supportsNativeToolAccess' | 'supportsSubagents' | 'fullCliAccessOnly'
  | 'reasoningInModelId' | 'reasoningOptions' | 'defaultReasoning' | 'supportsConcreteModelSelection'> & {
  id: EngineId; name: string; available: boolean; authStatus?: 'ok' | 'missing' | 'unknown';
  models?: RuntimeModelOption[];
  defaultModel?: string;
  unsupportedReason?: string;
};
/** One chat from the Dashboard or any app, newest first; appId is null for the Dashboard's own chats. */
export type RecentChat = { id: string; appId: string | null; title: string | null; updatedAt: number; running: boolean };
export type CodeCitation = { path: string; fileId?: string; start?: number; end?: number };
/** The switches under Chat settings, plus the Agent permissions switches. */
export type ChatBehavior = { alwaysOn: boolean; historyCompaction: boolean; stopOnExit: boolean;
  allowDeleteWithoutApproval: boolean } & NativeCapabilities;

export function agentPermissions({ alwaysOn: _alwaysOn, historyCompaction: _historyCompaction, stopOnExit: _stopOnExit,
  allowDeleteWithoutApproval: _allowDeleteWithoutApproval, ...capabilities }: ChatBehavior): NativeCapabilities {
  return capabilities;
}
export type ChatOperations = {
  'chat.behavior.get': { input: Record<string, never>; output: ChatBehavior };
  'chat.behavior.set': { input: { key: keyof ChatBehavior; value: boolean }; output: ChatBehavior };
  'plugins.disable': { input: { id: string }; output: object };
  'agent_plugins.disable': { input: { id: string; appId?: string }; output: object };
  // Read through isStillOn. `unknown` leaves the app's fuller row types intact where the contracts are combined.
  'plugins.list': { input: Record<string, never>; output: unknown };
  'agent_plugins.list': { input: { appId?: string }; output: unknown };
  'chat.file_links': { input: { appId: string; targets: string[] } | { appId: string; thread: string; runId: string }; output: CodeCitation[] };
  'chat.multi_agent_preference': { input: { value?: boolean; migrate?: true }; output: { value: boolean } };
  'chat.list': { input: { appId?: string }; output: ChatConversation[] };
  'chat.creation': { input: { appId: string }; output: { threadId: string } | null };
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
  'workspace.confirmation_answer': { input: { windowId: string; token: string; decision: 'approve' | 'deny' | 'cancel' }; output: object };
  'agent.inventory': { input: { rescan?: boolean }; output: AgentInventory[] };
};
export type ChatInvoke = <K extends keyof ChatOperations>(
  tool: K, input: ChatOperations[K]['input'], signal?: AbortSignal,
) => Promise<ChatOperations[K]['output']>;
