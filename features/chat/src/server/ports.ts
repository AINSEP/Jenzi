import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import type { ChatTracing, TurnTrace } from './turn-trace.ts';
import type { RuntimeAgentDef, RuntimeBuildOptions } from '@jini-ai/core/contracts/agents';
import type { ChatMessage } from '@jini-ai/chat/core';
import type { Principal, ToolDescriptor, ToolRegistration } from '@jini-ai/core';
import type { AgentPermissionApprovals } from '@jini-ai/mcp/federation/approvals';
import type { AgentBehaviorSettings } from '@jini-ai/core/settings';
import type { ErrorReporter, ErrorReporterPorts } from '@jini-ai/core/errors/reporter';
import type { ResolvedProviderCredential } from '@jini-ai/agent-runtime/providers/credentials';
import type { ProviderChatMessage, ProviderTurnEvent } from '@jini-ai/agent-runtime/providers/tool-turn';
import type { AssistantHostRequired, PreparedToolView } from '@jini-ai/daemon/host';
import type { createRunLifecycle, ToolExecutionResult } from '@jini-ai/daemon';
import type { ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';

export type BrowserSession = { close: () => Promise<void>; descriptors: () => Promise<ToolDescriptor[]> };
export type Snapshot = {
  platform: string;
  revision: { generation: number; revisionId?: string };
  changes: readonly unknown[];
};
type WorkspaceTurn<S extends Snapshot> = {
  id: string;
  snapshot: S;
  updated?: S;
  turnId?: string;
};
export type RunScope<S extends Snapshot, B extends BrowserSession> = {
  userMessage?: string;
  readOnlyLobby?: boolean;
  trace?: TurnTrace;
  workspace?: WorkspaceTurn<S>;
  previewRepair?: { platform: 'react' | 'vue' | 'expo' | 'linked'; revision: { revisionId: string; generation: number } };
  cwd?: string;
  ainsep?: B;
  pageContext?: unknown;
  replyLength?: 'short' | 'detailed';
  preferSubagents?: boolean;
  /** The owner's saved Agent permissions switches. Absent means no native access. */
  nativeCapabilities?: NativeCapabilities;
  appEntries?: boolean;
  folders?: string[];
  resumeSessionId?: string | null;
  onToolActivity?: () => void;
  onConfirm?: (card: ChatConfirmation) => Promise<'confirm' | 'deny'>;
};
type ChatConfirmation = Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure'> & {
  binding?: Readonly<Record<string, string | number>>;
};
type LifecycleEvent = Parameters<Parameters<ReturnType<typeof createRunLifecycle>['stream']>[0]['onEvent']>[0];
type NativeToolEvent = Extract<Extract<LifecycleEvent, { kind: 'agent' }>['payload'], { type: 'tool_use' | 'tool_result' }>;
type ScopeLookup<Scope> = (input: { runId: string }) => Scope | null;
type Connector = { command: string; args: string[]; env: Record<string, string> };

export interface ChatRuntimePorts<S extends Snapshot, B extends BrowserSession, Scope extends RunScope<S, B>> {
  operator: Principal;
  reporter: ErrorReporter;
  /** Cards for the CLI's own send, post, spend and delete tools. */
  approvals?: (scopeOf: ScopeLookup<Scope>) => AgentPermissionApprovals;
  readAlwaysOn?: () => Promise<boolean>;
  /** The owner's behavior switches; Jini reads allowDeleteWithoutApproval when no delete card can be shown. */
  readAgentBehavior?: () => Promise<AgentBehaviorSettings>;
  tracing?: ChatTracing;
  onAgentChildCrash?: (input: { agentId: string; signal: NodeJS.Signals }) => void;
  versions: ErrorReporterPorts['versions'];
  invalidInput: (message: string) => Error;
  launchOptions: (preferSubagents: boolean | undefined, agentId: string, agyApproved?: boolean, repair?: boolean,
    def?: RuntimeAgentDef | null, capabilities?: NativeCapabilities) => RuntimeBuildOptions & { multipleAgentsGuidance?: string };
  /** Prompt lines every turn keeps: owner approval, and the pointer to the host guide that holds landing and Preview rules. */
  guidance: { ownerApprovalInstruction: string; guideInstruction: string };
  connectors: { bridge: Connector; legacyAgy: Connector };
  bridge: (scopeOf: (input: { runId: string }) => Scope | null | undefined) => AssistantHostRequired<Scope, undefined, ChatMessage>['app'];
  browser: {
    load: () => Promise<{ tools: ToolDescriptor[]; guidance: string }>;
    openRun: (tools: ToolDescriptor[], onError: (error: unknown) => void) => B;
    registrations: (scopeOf: ScopeLookup<Scope>, principalId: string) => ToolRegistration[];
    route: (tool: ToolDescriptor, input: unknown) => { toolId: string; input: unknown };
  };
  tools: {
    catalogForScope: (workspace: boolean, appEntries?: boolean, repair?: boolean) => { tool: string }[];
    registrations: (scopeOf: ScopeLookup<Scope>, principalId: string) => ToolRegistration[];
    confirmation: (tool: string, input: unknown, signal: AbortSignal) => Promise<ChatConfirmation | undefined>;
  };
  workspace: {
    root: (id: string) => Promise<string>;
    readSource: (id: string, signal: AbortSignal) => Promise<S>;
    beginTurn: (id: string, snapshot: S, cwd: string, previewRepair?: true) => { turnId: string; observeNativeTool: (event: NativeToolEvent) => void };
    finishTurn: (id: string, turnId: string, signal: AbortSignal) => Promise<(S & { untrackedNativeEdit?: boolean }) | undefined>;
    appEntriesAvailable: (id: string) => Promise<boolean>;
  };
  installedSkills?: {
    /** Guidance navigation for the system prompt; `platform` adds that app platform's structure skills. */
    guidancePrompt: (platform?: string, snapshot?: S, onLoaded?: (ids: readonly string[]) => void,
      turn?: { repair: boolean; userMessage?: string; message?: object; pluginScope?: string }) => Promise<string>;
    /** `message` is one object per chat message, shared with `guidancePrompt` so both use one plugin read. */
    prepare: (input?: Pick<Scope, 'onConfirm'> & { message?: object; pluginScope?: string }) => Promise<Pick<PreparedToolView, 'descriptors' | 'executor'>>;
  };
  runHostedTurn: (input: {
    credential: ResolvedProviderCredential;
    messages: readonly ProviderChatMessage[];
    system: string;
    descriptors: () => Promise<readonly ToolDescriptor[]>;
    execute: (toolId: string, input: unknown, requireReadOnly: boolean) => Promise<ToolExecutionResult>;
    onEvent: (event: ProviderTurnEvent) => void;
    signal: AbortSignal;
  }) => Promise<void>;
}
