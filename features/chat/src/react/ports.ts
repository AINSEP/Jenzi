import type { ComponentType, ReactNode } from 'react';
import type { AssistantDockBinding } from '@jini-ai/admin/shell/components/AssistantDock/AssistantDock.binding';
import type { NativeCapabilities, NativeToolPolicyInput } from '@jini-ai/core/contracts/agents';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import type { AgentInventory, ChatInvoke, CodeCitation, WindowEvent } from '../contract.ts';

export type Landing = Extract<WindowEvent, { type: 'navigate' | 'history' }>;
export type ChangeExecution = (change: ExecutionConfig | ((previous: ExecutionConfig) => ExecutionConfig)) => void;
export type ConfirmationTransport = {
  shellWindowId: () => string;
  invoke: ChatInvoke;
};
type LaunchPolicy = NativeToolPolicyInput & { nativeCapabilities: NativeCapabilities };

export interface ChatDockPorts extends ConfirmationTransport {
  reply: import('../client/durable-run').ReplyIO;
  watchApprovals: (appId: string, receive: (reviews: Extract<WindowEvent, { type: 'confirmation' }>[]) => void) => () => void;
  createPortal: (children: ReactNode, target: Element) => ReactNode;
  openCode: (appId: string, citation: CodeCitation) => void;
  openAppLink: (route: string) => void;
  openMainChat: () => void;
  /** Opens the settings page where the API key is added. */
  openApiKeySettings: () => void;
  statusOf: (error: unknown) => number | undefined;
  isAppId: (id: string) => boolean;
  readPageContext: () => unknown;
  refreshLocalAccess: () => void;
  refreshExecution: () => void;
  completeWindowTurn: (appId: string | undefined, landing: Landing | undefined) => void;
  execution: {
    defaultConfig: ExecutionConfig;
    useSettings: () => { value?: ExecutionConfig | null; onChange: (next: ExecutionConfig) => void; waitForSave: () => Promise<void> };
    useCredentialConnected: (config: ExecutionConfig, change: ChangeExecution) => boolean;
    providerLabel: (id: string | null) => string | undefined;
    providerIconId: (id: string | null) => string | undefined;
    nativeLaunchOptions: LaunchPolicy;
    launchOptions: (preferSubagents: boolean, agentId: string | null | undefined, row?: AgentInventory,
      capabilities?: NativeCapabilities) => LaunchPolicy;
    hasNativeSubagents: boolean;
  };
  voice: {
    MicButton: ComponentType<{ active: boolean; onTranscript: (text: string) => void }>;
    useComposerVoiceInput: AssistantDockBinding['state']['hooks']['useComposerVoiceInput'];
  };
}

/** Where the shell hands over a drafted message, and how it learns the app's chat is open. */
export type DraftTarget = {
  current: ((text: string, image?: File) => Promise<void>) | null;
  opened?: (appId: string) => Promise<boolean>;
};
