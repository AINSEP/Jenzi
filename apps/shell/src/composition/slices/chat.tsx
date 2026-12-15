import { useCallback, type ComponentProps, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { bindChatDock, ToolConfirmationCard, type AssistantDockProps, type ChatDockPorts } from '@jenzi/chat/react';
import { defaultExecution, useExecutionSettings, useSettingsCredential } from '@jenzi/ai-providers/react';
import { presets, providerIconId } from '@jenzi/ai-providers';
import { JenziMicButton, useComposerVoiceInput } from '@jenzi/voice-input/react';
import type { ChatPaneComposerHandle } from '@jini-ai/chat/react';
import { publishContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { EXECUTION_NAMESPACE } from '@jini-ai/admin/shell/lib/execution-settings-ledger';
import { publishSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { navigation } from '../../app/hooks';
import { stepPageHistory } from '../../app/history.hooks';
import { readPageContext } from '../../app/page-context';
import { ApiError, invoke, shellWindowId } from '../../shared/api';
import { appIdPattern, type AgentReply, type AppSummary, type WorkspaceSnapshot } from '../../shared/contracts';
import { displayedLaunchOptions, nativeLaunchOptions, supportsMultiAgent } from '../../shared/engine-policy';
import { appAdminPath, codeCitationPath } from '../../shared/shell-pages';

export { DockKit } from '@jenzi/chat/react';

const transport = { invoke, shellWindowId };
const ports: ChatDockPorts = {
  ...transport,
  createPortal,
  openCode: (id, citation) => navigation.navigate({ base: '', routePath: codeCitationPath(id, citation) }),
  statusOf: error => error instanceof ApiError ? error.status : undefined,
  isAppId: id => appIdPattern.test(id),
  readPageContext,
  refreshLocalAccess: () => publishSettingsRefresh(['local-access']),
  refreshExecution: () => publishSettingsRefresh([EXECUTION_NAMESPACE]),
  completeWindowTurn(appId, landing) {
    publishContentRefresh({ resources: ['trash', 'secrets', 'appearance', ...(appId ? [appAdminPath(appId, 'content', true)] : [])] });
    if (landing?.type === 'navigate') navigation.navigate({ base: '', routePath: landing.route });
    else if (landing?.type === 'history') stepPageHistory(landing.direction);
  },
  execution: {
    defaultConfig: defaultExecution,
    useSettings: useExecutionSettings,
    useCredentialConnected: (config, change) => useSettingsCredential(config, change).connected,
    providerLabel: id => presets.find(candidate => candidate.id === id)?.title,
    providerIconId,
    launchOptions: displayedLaunchOptions, nativeLaunchOptions, supportsMultiAgent,
  },
  voice: { MicButton: JenziMicButton, useComposerVoiceInput: () => useComposerVoiceInput<ChatPaneComposerHandle>() },
};
const Dock: ComponentType<AssistantDockProps> = bindChatDock(ports);

export function AssistantDock({ onReply, ...props }: Omit<ComponentProps<typeof Dock>, 'onResult'> & { onReply?: (reply: AgentReply) => void }) {
  const onResult = useCallback((kind: 'app' | 'workspace', data: string) => {
    if (kind === 'app') onReply?.({ text: '', app: JSON.parse(data) as AppSummary });
    else onReply?.({ text: '', workspace: JSON.parse(data) as WorkspaceSnapshot });
  }, [onReply]);
  return <Dock {...props} onResult={onResult} />;
}

export function ShellToolConfirmation(props: Omit<ComponentProps<typeof ToolConfirmationCard>, 'transport'>) {
  return <ToolConfirmationCard {...props} transport={transport} />;
}
