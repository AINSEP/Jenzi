import { executionClient } from './execution-client';
import { chatTransport } from './chat-transport';
import type { ComponentProps, ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { bindChatDock, ToolConfirmationCard, type AssistantDockProps, type ChatDockPorts } from '@jenzi/chat/react';
import { defaultExecution, useExecutionSettings, useSettingsCredential } from '@jenzi/ai-providers/react';
import { presets, providerIconId } from '@jenzi/ai-providers';
import { JenziMicButton, useComposerVoiceInput } from '@jenzi/voice-input/react';
import type { ChatPaneComposerHandle } from '@jini-ai/chat/react';
import { publishContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { CHAT_DISPLAY_NAMESPACE } from '@jini-ai/admin/shell/components/AssistantDock/chat-display-preferences';
import { EXECUTION_NAMESPACE } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { publishSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { navigation } from '../../app/hooks';
import { stepPageHistory } from '../../app/history.hooks';
import { readPageContext } from '../../app/page-context';
import { ApiError, invoke, shellWindowId } from '../../shared/api';
import { subscribeWorkspace } from '../../shared/workspace-events';
import { appIdPattern, type AgentReply } from '../../shared/contracts';
import { useAssistantDockResult } from './chat.hooks';
import { displayedLaunchOptions, nativeLaunchOptions, enginesWithNativeSubagents } from '../../shared/engine-policy-display';
import { appAdminPath, codeCitationPath, pagePaths } from '../../shared/shell-pages';


const transport = { invoke, shellWindowId };
const ports: ChatDockPorts = {
  ...transport, reply: chatTransport,
  watchApprovals: (id, receive) => subscribeWorkspace({ topic: 'approvals', id }, data => {
    if (Array.isArray(data)) receive(data);
  }),
  createPortal,
  openCode: (id, citation) => navigation.navigate({ base: '', routePath: codeCitationPath(id, citation) }),
  openAppLink: routePath => navigation.navigate({ base: '', routePath }),
  openMainChat: () => navigation.navigate({ base: '', routePath: pagePaths.chat }),
  openApiKeySettings: () => navigation.navigate({ base: '', routePath: pagePaths.settings + '?tab=agents' }),
  statusOf: error => error instanceof ApiError ? error.status : undefined,
  isAppId: id => appIdPattern.test(id),
  readPageContext,
  refreshLocalAccess: () => publishSettingsRefresh(['local-access']),
  refreshExecution: () => publishSettingsRefresh([EXECUTION_NAMESPACE, CHAT_DISPLAY_NAMESPACE]),
  completeWindowTurn(appId, landing) {
    publishContentRefresh({ resources: ['trash', 'secrets', 'appearance', ...(appId ? [appAdminPath(appId, 'content', true)] : [])] });
    if (!landing) return;
    // A completion may still arrive while React is replacing the old app's dock.
    const active = readPageContext().appId;
    const origin = landing.originAppId === undefined ? appId : landing.originAppId;
    if (active && active !== origin) return;
    if (landing.type === 'navigate') navigation.navigate({ base: '', routePath: landing.route });
    else if (landing.type === 'history') stepPageHistory(landing.direction);
  },
  execution: {
    defaultConfig: defaultExecution,
    useSettings: () => useExecutionSettings(executionClient),
    useCredentialConnected: (config, change) => useSettingsCredential(config, change, executionClient).connected,
    providerLabel: id => presets.find(candidate => candidate.id === id)?.title,
    providerIconId,
    launchOptions: displayedLaunchOptions, nativeLaunchOptions, hasNativeSubagents: enginesWithNativeSubagents.size > 0,
  },
  voice: { MicButton: JenziMicButton, useComposerVoiceInput: () => useComposerVoiceInput<ChatPaneComposerHandle>() },
};
const Dock: ComponentType<AssistantDockProps> = bindChatDock(ports);

export function AssistantDock({ onReply, ...props }: Omit<ComponentProps<typeof Dock>, 'onResult'> & { onReply?: (reply: AgentReply) => void }) {
  const onResult = useAssistantDockResult(onReply);
  return <Dock {...props} onResult={onResult} />;
}

export { useChatBehavior } from '@jenzi/chat/react';

export function ShellToolConfirmation(props: Omit<ComponentProps<typeof ToolConfirmationCard>, 'transport'>) {
  return <ToolConfirmationCard {...props} transport={transport} />;
}
