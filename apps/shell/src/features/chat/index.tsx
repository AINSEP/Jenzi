import { createContext, useContext, useMemo, useRef } from 'react';
import { bindAssistantDockShell, type AssistantDockBinding } from '@jini-ai/admin/shell/components/AssistantDock/AssistantDock.binding';
import { DockHeader } from '@jini-ai/admin/shell/components/AssistantDock/DockHeader';
import { DockHeaderTip } from '@jini-ai/admin/shell/components/AssistantDock/DockHeaderTip';
import { DockLeadingAccessory } from '@jini-ai/admin/shell/components/AssistantDock/DockLeadingAccessory';
import { emptyComposerCapabilityProjection } from '@jini-ai/admin/screens/plugins/composer-capabilities';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { interpolate } from '@jini-ai/core/text';
import { isTerminalRunStatus, type ChatMessage } from '@jini-ai/chat/core';
import {
  ChatSettingsDialog, JiniChatProvider, ChatSurfacesProvider, createDaemonAttachmentUploader,
  createExtEventRendererRegistry, useChatSettingsDialog, useT, type ChatSurfaces,
} from '@jini-ai/chat/react';
import { ChatPane } from '@jini-ai/chat/react/chat-pane';
import { RemixIcon } from '@jini-ai/ui';
import { buildA2uiCatalogFromRegistry } from '@jini-ai/ui/a2ui';
import '@jini-ai/chat/react/styles/chat-settings.css';
import { attachmentHint, attachmentImageType, attachmentText, maxAttachmentBytes, maxBatchBytes, maxFiles, maxTextBytes } from '../../shared/attachment-policy';
import type { AgentReply, AppSummary } from '../../shared/contracts';
import { nativeLaunchOptions } from '../../shared/engine-policy';
import { runtimeAccess, useEngineSelection, useScopedThread, useScopedTransport } from './hooks';
import { useDockPreferences } from './preferences';

const noop = () => {};
const nothing = () => null;
const emptyMessages = async (): Promise<ChatMessage[]> => [];
const registry = createExtEventRendererRegistry({});
const capabilities = { composerCapabilities: emptyComposerCapabilityProjection() };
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

const surfaces = {
  mcpUi: { Host: nothing },
  interactiveUi: { defaultRegistry: { list: () => [], resolveById: () => null } },
  a2ui: { catalogFromRegistry: buildA2uiCatalogFromRegistry },
  page: { getModelContext: () => undefined },
} satisfies ChatSurfaces;

const localExecution: ExecutionConfig = {
  mode: 'local-cli', localCli: { agentId: 'claude' },
  byok: { model: '', apiKey: '', baseUrl: '', protocol: 'anthropic', providerId: null },
};
const noNativeFolder = { available: false, picking: false, pickFolder: noop };
const closedDrop = { notice: null, dismiss: noop, retry: noop, handleDropCapture: noop, insertFolderPath: noop, showPathHint: noop };
const permissionLabels = {
  shell: ['Shell', 'Run native commands.'], fileWrite: ['File edits', 'Create and edit files directly.'],
  userMcp: ['Personal MCP servers', 'Use the CLI’s configured MCP tools.'], subagents: ['Subagents', 'Delegate work on engines that support it.'],
  userSettings: ['Personal settings', 'Load the CLI’s own settings.'], web: ['Web tools', 'Use the engine’s native web tools.'],
  workflows: ['Workflows', 'Use the CLI’s native workflows.'], loginEnvironment: ['Login environment', 'Use the local CLI environment.'],
} satisfies Record<keyof typeof nativeLaunchOptions.nativeCapabilities, [string, string]>;
const fullPermissions = { enabled: true, canEdit: false, nativeToolPolicy: nativeLaunchOptions, onChange: noop,
  unavailableReason: 'Jenzi runs local engines with full CLI access.', capabilities: Object.entries(nativeLaunchOptions.nativeCapabilities)
    .map(([key, enabled]) => {
      const [label, description] = permissionLabels[key as keyof typeof permissionLabels];
      return { key, enabled, label, description };
    }) };

const DockHost = createContext<{
  title: string; close: () => void; expand: () => void; expanded: boolean;
  chats: ReturnType<typeof useScopedThread>;
  preferences: ReturnType<typeof useDockPreferences>;
  engine: ReturnType<typeof useEngineSelection>;
  transport: ReturnType<typeof useScopedTransport>;
} | null>(null);

function useDockHost() {
  const host = useContext(DockHost);
  if (!host) throw new Error('The assistant dock needs its Jenzi host.');
  return host;
}

function DockTitle({ displayTitle }: { displayTitle: string }) {
  return <span className="jenzi-assistant-pill"><RemixIcon name="sparkling-2-line" size={14} /><span>{displayTitle}</span></span>;
}

// Jini supplies the dock, state lifecycle and pane. Jenzi binds local CLI and workspace effects.
const binding: AssistantDockBinding = {
  state: {
    kit: { ChatPane },
    hooks: {
      useDockRendererRegistry: () => ({ registry, mcpUiToolCaller: noop }),
      useAdminBrowserAgentSettings: () => ({ enabled: false }),
      useChrome: () => {
        const { title } = useDockHost();
        return { locale: 'en', chatI18n: { locale: 'en', t: (key, vars) => interpolate({ template: key, vars: vars ?? {} }) },
          t: ({ key }) => key === 'Chats' ? 'New chat'
            : key === 'Ask the assistant to do something…' ? 'Message Jenzi…'
            : key === 'Hello! Ask me to help with your site.' ? (title === 'Jenzi assistant'
              ? 'How can I help?' : 'What do you want to build?') : key };
      },
      useChatDisplayPreferences: () => useDockHost().preferences.display,
      useChatAgentPlugins: () => useDockHost().preferences.plugins,
      useAssistantRuntimePreferences: () => useDockHost().preferences.runtime,
      useChatSettingsDialog,
      useDockAgentPermissions: ({ openSettings }) => ({ ...fullPermissions, onMoreSettings: openSettings }),
      useExecutionConfig: () => {
        const { localCliSelection: { agentId, reasoning } } = useDockHost().engine;
        const executionConfig = useMemo(() => ({
          ...localExecution,
          localCli: { agentId, reasoningByAgentId: agentId && reasoning ? { [agentId]: reasoning } : undefined },
        }), [agentId, reasoning]);
        const executionConfigRef = useRef(executionConfig);
        executionConfigRef.current = executionConfig;
        return { executionConfig, executionConfigRef, setExecutionConfig: noop,
          handleExecutionModeChange: noop, hasStoredAdminKey: false, configLoaded: true };
      },
      useDockExecutionPolicy: ({ controller }) => ({
        ...controller, visibility: 'local', note: null, runtimeAccess: (port) => port,
        agents: ({ agents }) => agents, selectionChange: ({ change }) => change,
      }),
      usePrewarm: nothing,
      useByokRuntimeSeam: () => ({ byokRuntime: { model: '', models: [] }, handleByokModelChange: noop }),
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
      useComposerVoiceInput: () => ({ composerHandle: useRef(null), insertTranscript: noop }),
      useDropBridge: () => closedDrop,
      useNativeFolderPicker: () => noNativeFolder,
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
      nativeFolderPickerDeps: { probe: async () => {}, pick: async () => ({ path: null }), isDialogAlreadyOpen: () => false },
      MESSAGE_CHANGE_DEPS: { isTerminalRunStatus },
      publishMessages: noop,
      resolveAssistantConversationTitle: ({ fallback }) => fallback,
      defaultAssistantChatsPort: { loadMessages: emptyMessages },
      lookupOwnedConversation: async () => false,
      assistantTitleKey: 'Jenzi assistant',
    },
  },
  pane: {
    kit: {
      JiniChatProvider, ChatSettingsDialog, ConversationTitle: DockTitle,
      DockLeadingAccessory: (props) => <>
        <DockLeadingAccessory {...props} />
        <p className="jenzi-attachment-hint">{attachmentHint}</p>
      </>,
      DockCleanupHeader: ({ chatCleanup: _cleanup, ChatCleanupSelectionActions: _actions, ...header }) => {
        const host = useDockHost();
        return <>
          <DockHeader {...header} activeTitle={host.title} conversationTools={null} />
          <div className="jenzi-dock-actions">
            <button type="button" className="jini-assistant-dock-icon-button jenzi-dock-expand"
              aria-label={host.expanded ? 'Collapse assistant panel' : 'Expand assistant panel'}
              aria-expanded={host.expanded} onClick={host.expand}>
              <RemixIcon name={host.expanded ? 'arrow-down-s-line' : 'arrow-up-s-line'} size={18} />
            </button>
            <DockHeaderTip label="Close assistant"><button type="button" className="jini-assistant-dock-icon-button"
              aria-label="Close assistant" onClick={host.close}><RemixIcon name="close-line" size={18} /></button></DockHeaderTip>
          </div>
        </>;
      },
      ChatCleanupPanel: nothing, ChatCleanupSelectionActions: nothing, SkillInstallConfirmation: nothing,
      PushToTalkMicButton: nothing, chat: { useT },
    },
    hooks: {
      useDockChatCleanup: () => ({
        listHooks: undefined, open: false, selectedIds: [], select: noop, togglePin: noop,
        visibleConversations: ({ conversations }) => conversations,
      }),
      useWiredAssistantSubagentsSettings: () => ({ tooltipKey: null }),
    },
    deps: {
      createAdminTypedAnswerPoster: () => Object.assign(async () => 'not-pending' as const, { toolName: '' }),
      createMidRunMessagePoster: () => async () => 'unsupported',
      fetch, baseUrl: '',
      onSecretRedacted: noop,
      translateAiAssistant: ({ key }) => key,
      skillInstallConfirmationHost: {} as AssistantDockBinding['pane']['deps']['skillInstallConfirmationHost'],
      voiceInputEnabled: false, isDesktopAdmin: () => false,
      assistantTitleKey: 'Jenzi assistant',
      folderWindowNoteKey: 'Folder window opened on this computer',
      localCliDataAttribute: 'data-jenzi-local-cli',
    },
  },
};
const BoundAssistantDock = bindAssistantDockShell(binding);

/** Supply the active workspace's thread and transport to the same shared dock as Tovu. */
export function AssistantDock({ app, close, expand, expanded, onReply, onSettled }: {
  app?: AppSummary; close: () => void; expand: () => void; expanded: boolean;
  onReply?: (reply: AgentReply) => void; onSettled?: () => void;
}) {
  const chats = useScopedThread(app?.id);
  const preferences = useDockPreferences();
  const engine = useEngineSelection();
  const transport = useScopedTransport({ appId: app?.id, threadId: chats.activeId,
    replyLength: preferences.runtime.preferences.replyLength, onReply, onSettled });
  return <DockHost.Provider value={{ title: app?.name ?? 'Jenzi assistant', close, expand, expanded, chats, preferences, engine, transport }}>
    <ChatSurfacesProvider surfaces={surfaces}>
      <BoundAssistantDock principalId="jenzi-operator" query={null} useConversationDeepLink={noop} />
    </ChatSurfacesProvider>
  </DockHost.Provider>;
}
