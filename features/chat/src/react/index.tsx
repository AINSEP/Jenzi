import type { WindowEvent } from '../contract.ts';
import { attachmentHint, attachmentImageType, attachmentText, maxAttachmentBytes, maxBatchBytes, maxFiles, maxTextBytes } from '../attachment-policy.ts';
import type { ChatDockPorts } from './ports';
export type { ChatDockPorts } from './ports';
export { DockKit } from './kit';
export { ToolConfirmationCard } from './tool-confirmation';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { bindAssistantDockShell, type AssistantDockBinding } from '@jini-ai/admin/shell/components/AssistantDock/AssistantDock.binding';
import { DockHeader } from '@jini-ai/admin/shell/components/AssistantDock/DockHeader';
import { DockHeaderTip } from '@jini-ai/admin/shell/components/AssistantDock/DockHeaderTip';
import { emptyComposerCapabilityProjection } from '@jini-ai/admin/screens/plugins/composer-capabilities';
import { interpolate } from '@jini-ai/core/text';
import { conversationTitleForDisplay, isTerminalRunStatus } from '@jini-ai/chat/core';
import {
  ChatSettingsDialog, ConversationTitle, JiniChatProvider, ChatSurfacesProvider, createDaemonAttachmentUploader,
  createExtEventRendererRegistry, useChatSettingsDialog, useT, type ChatSurfaces,
} from '@jini-ai/chat/react';
import { ChatPane, type ChatPaneProps, type UseChatPaneOptions } from '@jini-ai/chat/react/chat-pane';
import { RemixIcon } from '@jini-ai/ui';
import { buildA2uiCatalogFromRegistry } from '@jini-ai/ui/a2ui';
import { Button } from '@jini-ai/ui-kit/react';
import '@jini-ai/chat/react/styles/chat-settings.css';
import { AgyApprovalCard } from './agy-approval';
import { RetryTurnSlot, type RetryTurn } from './retry-turn';
import { ToolConfirmationCard } from './tool-confirmation';
import { bindScopedThread, createRuntimeAccess, useAgyApproval, useConfirmationOffer, useDockPreferences, useEngineSelection, useFullDockTitleTooltip, useScopedChatPane, useScopedTransport, type SendPreviewRepair } from './hooks';
import { isDesktop, createNativeFolderPickerDeps, useScopedFolderDrop } from './folders';

export type AssistantDockProps = {
  app?: { id: string; name: string }; open: boolean; close: () => void; expand: () => void; expanded: boolean;
  onTerminalAction: (event: Extract<WindowEvent, { type: 'terminal' }>) => void;
  onResult?: (kind: 'app' | 'workspace', data: string) => void; onSettled?: () => void;
  repairSender?: { current: SendPreviewRepair | null };
};

const noop = () => {};
const nothing = () => null;
const registry = createExtEventRendererRegistry({});
const capabilities = { composerCapabilities: emptyComposerCapabilityProjection() };
const surfaces = {
  mcpUi: { Host: nothing },
  interactiveUi: { defaultRegistry: { list: () => [], resolveById: () => null } },
  a2ui: { catalogFromRegistry: buildA2uiCatalogFromRegistry },
  page: { getModelContext: () => undefined },
} satisfies ChatSurfaces;

const permissionLabels = {
  shell: ['Shell', 'Run native commands.'], fileWrite: ['File edits', 'Create and edit files directly.'],
  userMcp: ['Personal MCP servers', 'Use the CLI’s configured MCP tools.'], subagents: ['Subagents', 'Delegate work on engines that support it.'],
  userSettings: ['Personal settings', 'Load the CLI’s own settings.'], web: ['Web tools', 'Use the engine’s native web tools.'],
  workflows: ['Workflows', 'Use the CLI’s native workflows.'], loginEnvironment: ['Login environment', 'Use the local CLI environment.'],
} satisfies Record<keyof ChatDockPorts['execution']['nativeLaunchOptions']['nativeCapabilities'], [string, string]>;
const DockHost = createContext<{
  title: string; appId?: string; open: boolean; close: () => void; expand: () => void; expanded: boolean;
  chats: ReturnType<ReturnType<typeof bindScopedThread>>;
  preferences: ReturnType<typeof useDockPreferences>;
  engine: ReturnType<typeof useEngineSelection>; byokConnected: boolean;
  transport: ReturnType<typeof useScopedTransport>;
  repairSender?: { current: SendPreviewRepair | null };
} | null>(null);

function useDockHost() {
  const host = useContext(DockHost);
  if (!host) throw new Error('The assistant dock needs its Jenzi host.');
  return host;
}

function useDockChatPane(options: UseChatPaneOptions) {
  const { appId, repairSender, chats, engine } = useDockHost();
  return useScopedChatPane(appId, options, engine.waitForSave, repairSender, chats.opening);
}

function RetryTurnNotice() {
  const slot = useContext(RetryTurnSlot);
  const [busy, setBusy] = useState(false);
  const turn = slot?.turn;
  if (!turn) return null;
  return <div className="jenzi-chat-retry">
    <span>The last reply did not finish.</span>
    <Button variant="secondary" agentHandle={false} disabled={busy} onPress={() => {
      setBusy(true);
      void turn.run().catch(error => console.error('Jenzi could not retry the reply', error)).finally(() => setBusy(false));
    }}>Retry</Button>
  </div>;
}

function ScopedChatPane(props: ChatPaneProps) {
  const { chats } = useDockHost();
  const [turn, setTurn] = useState<RetryTurn | null>(null);
  const slot = useMemo(() => ({ turn, publish: setTurn }), [turn]);
  return <RetryTurnSlot.Provider value={slot}>
    <div className="jenzi-chat-pane-shell">
      <RetryTurnNotice />
      <ChatPane {...props} disabled={props.disabled || !!chats.opening} useChatPaneHook={useDockChatPane} />
    </div>
  </RetryTurnSlot.Provider>;
}

function DockTitle({ displayTitle, ...props }: Parameters<typeof ConversationTitle>[0]) {
  const ref = useFullDockTitleTooltip(displayTitle);
  const chars = Array.from(displayTitle);
  const label = chars.length > 20 ? chars.slice(0, 19).join('') + '…' : displayTitle;
  return <span ref={ref} className="jenzi-assistant-pill">
    <ConversationTitle {...props} displayTitle={label} />
  </span>;
}

export function bindChatDock(ports: ChatDockPorts) {
  const { launchOptions, nativeLaunchOptions, supportsMultiAgent } = ports.execution;
  const runtimeAccess = createRuntimeAccess(ports.invoke);
  const nativeFolderPickerDeps = createNativeFolderPickerDeps(ports);
  const useScopedThread = bindScopedThread(ports);

  const uploadToDaemon = createDaemonAttachmentUploader({ baseUrl: '' }, {
    maxAttachmentBytes, maxAttachmentCount: maxFiles, maxBatchBytes,
  });

  /** Reject an unusable selection before staging any of its files. */
  const upload: typeof uploadToDaemon = async (files, options) => {
    if (files.length > maxFiles) throw new Error(attachmentHint);
    for (const file of files) {
      options?.signal?.throwIfAborted();
      if (file.size > maxAttachmentBytes) throw new Error(`${file.name}: ${attachmentHint}`);
      if (attachmentImageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) continue;
      if (file.size > maxTextBytes || attachmentText(new Uint8Array(await file.arrayBuffer())) === undefined) {
        throw new Error(`${file.name}: ${attachmentHint}`);
      }
    }
    return uploadToDaemon(files, options);
  };

  const fullPermissions = { enabled: true, canEdit: false, nativeToolPolicy: nativeLaunchOptions, onChange: noop,
    unavailableReason: 'Use Multi-agent in the dock settings to control subagents. Other local CLI permissions are fixed.', capabilities: Object.entries(nativeLaunchOptions.nativeCapabilities)
      .map(([key, enabled]) => {
        const [label, description] = permissionLabels[key as keyof typeof permissionLabels];
        return { key, enabled, label, description };
      }) };

  // Jini supplies the dock, state lifecycle and pane. Jenzi binds local CLI and workspace effects.
  const binding: AssistantDockBinding = {
    state: {
      kit: { ChatPane: ScopedChatPane },
      hooks: {
        useDockRendererRegistry: () => ({ registry, mcpUiToolCaller: noop }),
        useAdminBrowserAgentSettings: () => ({ enabled: false }),
        useChrome: () => {
          const { title, appId } = useDockHost();
          return { locale: 'en', chatI18n: { locale: 'en', t: (key, vars) => interpolate({ template: key, vars: vars ?? {} }) },
            t: ({ key }) => key === 'Assistant' ? title
              : key === 'Prefer subagents' ? 'Multi-agent'
              : key === 'Ask the assistant to do something…' ? 'Message Jenzi…'
              : key === 'Hello! Ask me to help with your site.' ? (appId ? 'What do you want to build?' : 'How can I help?') : key };
        },
        useChatDisplayPreferences: () => useDockHost().preferences.display,
        useChatAgentPlugins: () => useDockHost().preferences.plugins,
        useAssistantRuntimePreferences: () => useDockHost().preferences.runtime,
        useChatSettingsDialog,
        useDockAgentPermissions: ({ openSettings }) => {
          const { engine, preferences } = useDockHost();
          if (engine.executionConfig.mode === 'byok') {
            return { ...fullPermissions, enabled: false, nativeToolPolicy: undefined,
              unavailableReason: 'Hosted models can use Jenzi tools, not native CLI permissions.', capabilities: [], onMoreSettings: openSettings };
          }
          const nativeToolPolicy = launchOptions(preferences.runtime.preferences.preferSubagents, engine.localCliSelection.agentId);
          return { ...fullPermissions, nativeToolPolicy, onMoreSettings: openSettings,
            enabled: Object.values(nativeToolPolicy.nativeCapabilities).every(Boolean),
            capabilities: fullPermissions.capabilities.map((row) => ({ ...row, enabled: nativeToolPolicy.nativeCapabilities[row.key as keyof typeof nativeToolPolicy.nativeCapabilities] })) };
        },
        useExecutionConfig: () => {
          const { engine: { executionConfig, setExecutionConfig, configLoaded }, byokConnected } = useDockHost();
          const executionConfigRef = useRef(executionConfig);
          executionConfigRef.current = executionConfig;
          return { executionConfig, executionConfigRef, setExecutionConfig, configLoaded,
            handleExecutionModeChange: mode => setExecutionConfig(previous => {
              const nextMode = mode === 'api' ? 'byok' : 'local-cli';
              return previous.mode === nextMode ? previous : { ...previous, mode: nextMode };
            }),
            hasStoredAdminKey: byokConnected };

        },
        useDockExecutionPolicy: ({ controller }) => ({
          ...controller, visibility: 'local', note: null, runtimeAccess: (port) => port,
          agents: ({ agents }) => agents, selectionChange: ({ change }) => change,
        }),
        usePrewarm: nothing,
        useByokRuntimeSeam: () => {
          const { engine, byokConnected } = useDockHost();
          const byok = engine.executionConfig.byok;
          const providerLabel = ports.execution.providerLabel(byok.providerId);
          return { byokRuntime: { model: byokConnected ? byok.model : '', providerLabel,
            iconId: byok.providerId === 'anthropic' ? 'claude' : 'codex', models: [] }, handleByokModelChange: noop };
        },
        useLocalCliSelectionSeam: () => useDockHost().engine,
        useChatsSeam: () => useDockHost().chats,
        useAssistantTransport: () => useDockHost().transport,
        useAttachmentUploaderSeam: () => upload,
        useAttachmentValidatorSeam: () => async () => [],
        useSkillInstall: () => ({ pending: null, busy: false, error: null, cancel: noop, confirm: noop, proposeFiles: async () => {}, fail: noop }),
        useRuntimeAccess: () => runtimeAccess,
        useAgentsPlaceholder: () => undefined,
        useComposerCapabilitiesSeam: () => capabilities,
        useDiscoverySelect: () => async () => {},
        useComposerVoiceInput: ports.voice.useComposerVoiceInput,
        useDropBridge: (input) => {
          const { appId, chats } = useDockHost();
          return useScopedFolderDrop(ports, (appId ?? 'agent') + ':' + chats.paneKey, input);
        },
        useConversationRefreshSignal: () => undefined,
      },
      deps: {
        agUiApprovals: { answersExchange: () => false, answer: async () => false },
        translateMedia: ({ key }) => key,
        legacyManifestNames: [],
        createExecutionPort: () => ({
          detectLocalAgents: async () => (await runtimeAccess.listAgents()).map((agent) => ({ ...agent, label: agent.name, installed: agent.available })),
        }),
        selectedAgentWarning: ({ agents, agentId }) => {
          const agent = agents.find(({ id }) => id === agentId);
          return agent?.authStatus === 'missing' ? `Sign in to ${agent.label} to start a turn.` : null;
        },
        nativeFolderPickerDeps,
        MESSAGE_CHANGE_DEPS: { isTerminalRunStatus },
        publishMessages: noop,
        resolveAssistantConversationTitle: ({ fallback, chats }) => {
          const chat = chats.conversations.find(({ id }) => id === chats.activeId);
          return chat && conversationTitleForDisplay({ title: chat.title, titleSource: chat.titleSource,
            firstPrompt: chats.initialMessages.find(({ role }) => role === 'user')?.content }) || fallback;
        },
        defaultAssistantChatsPort: { loadMessages: async () => [] },
        lookupOwnedConversation: async () => false,
        assistantTitleKey: 'Assistant',
      },
    },
    pane: {
      kit: {
        JiniChatProvider, ChatSettingsDialog, ConversationTitle: DockTitle,
        DockCleanupHeader: ({ chatCleanup: _cleanup, ChatCleanupSelectionActions: _actions, ...header }) => {
          const host = useDockHost();
          return <>
            {host.chats.opening
              ? <div className="jini-chat-pane__header" role="status">{host.chats.opening}</div>
              : <DockHeader {...header} runtime={header.runtime && { ...header.runtime,
                visible: { ...header.runtime.visible, preferSubagents: header.mode === 'local-cli' && supportsMultiAgent(header.agentId) } }}
                conversationTools={null} />}
            <div className="jenzi-dock-actions">
              <button type="button" className="jini-assistant-dock-icon-button jenzi-dock-expand"
                aria-label={host.expanded ? 'Collapse assistant panel' : 'Expand assistant panel'}
                aria-expanded={host.expanded} onClick={host.expand}>
                <RemixIcon name={host.expanded ? 'contract-left-right-line' : 'expand-left-right-line'} size={18} />
              </button>
              <DockHeaderTip label="Close assistant"><button type="button" className="jini-assistant-dock-icon-button"
                aria-label="Close assistant" onClick={host.close}><RemixIcon name="close-line" size={18} /></button></DockHeaderTip>
            </div>
          </>;
        },
        ChatCleanupPanel: nothing, ChatCleanupSelectionActions: nothing, SkillInstallConfirmation: nothing,
        PushToTalkMicButton: ({ onTranscript }) => {
          const { open, chats } = useDockHost();
          return <ports.voice.MicButton key={chats.paneKey} active={open} onTranscript={onTranscript} />;
        }, chat: { useT },
      },
      hooks: {
        useDockChatCleanup: () => ({
          listHooks: undefined, open: false, selectedIds: [], select: noop, togglePin: noop,
          visibleConversations: ({ conversations }) => conversations,
        }),
        useWiredAssistantSubagentsSettings: ({ mode, agentId }) => {
          const { preferences } = useDockHost();
          return { tooltipKey: mode === 'local-cli' && supportsMultiAgent(agentId)
            && preferences.runtime.preferences.preferSubagents ? 'Multi-agent is on' : null };
        },
      },
      deps: {
        createAdminTypedAnswerPoster: () => Object.assign(async () => 'not-pending' as const, { toolName: '' }),
        createMidRunMessagePoster: () => async () => 'unsupported',
        fetch, baseUrl: '',
        onSecretRedacted: noop,
        translateAiAssistant: ({ key }) => key,
        skillInstallConfirmationHost: {} as AssistantDockBinding['pane']['deps']['skillInstallConfirmationHost'],
        voiceInputEnabled: true, isDesktopAdmin: isDesktop,
        assistantTitleKey: 'Assistant',
        folderWindowNoteKey: 'Folder window opened on this computer',
        localCliDataAttribute: 'data-jenzi-local-cli',
      },
    },
  };
  const BoundAssistantDock = bindAssistantDockShell(binding);

  /** Supply the active workspace's thread and transport to the same shared dock as Tovu. */
  return function AssistantDock({ app, open, close, expand, expanded, onResult, onSettled, onTerminalAction, repairSender }: AssistantDockProps) {
    const chats = useScopedThread(app?.id);
    const preferences = useDockPreferences();
    const engine = useEngineSelection(ports.execution);
    const byokConnected = ports.execution.useCredentialConnected(engine.executionConfig, engine.setExecutionConfig);
    const agyApproval = useAgyApproval(ports.invoke);
    const { confirmation, onConfirmation } = useConfirmationOffer();
    const transport = useScopedTransport({ ports, config: { appId: app?.id, chats, executionMode: engine.executionConfig.mode, configLoaded: engine.configLoaded,
      replyLength: preferences.runtime.preferences.replyLength, preferSubagents: preferences.runtime.preferences.preferSubagents,
      onResult, onSettled, onConfirmation, onTerminalAction, requestAgyApproval: agyApproval.request } });
    return <DockHost.Provider value={{ title: app?.name ?? 'Assistant', appId: app?.id, open, close, expand, expanded, chats, preferences, engine, transport, byokConnected, repairSender }}>
      <ChatSurfacesProvider surfaces={surfaces}>
        <BoundAssistantDock principalId="jenzi-operator" query={null} useConversationDeepLink={noop} />
        {confirmation && <ToolConfirmationCard key={confirmation.token} {...confirmation} transport={ports} onClose={() =>
          onConfirmation({ type: 'confirmation', token: confirmation.token })} />}
        {agyApproval.offer && <AgyApprovalCard offer={agyApproval.offer} />}
      </ChatSurfacesProvider>
    </DockHost.Provider>;
  };
}
