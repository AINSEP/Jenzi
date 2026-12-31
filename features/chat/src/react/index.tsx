import { permissionLabels } from '../agent-permissions.ts';
import { historyOmittedCode, replyCutCode, type WindowEvent } from '../contract.ts';
import { attachmentHint, attachmentImageType, attachmentKind } from '../attachment-policy.ts';
import type { ChatDockPorts, DraftTarget } from './ports';
export type { ChatDockPorts } from './ports';
export { DockConversationList } from './kit';
export { clearAppChatQueue } from './hooks';
export { ToolConfirmationCard } from './tool-confirmation';
export { useChatBehavior } from './behavior/hooks';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { bindAssistantDockShell, type AssistantDockBinding } from '@jini-ai/admin/shell/components/AssistantDock/AssistantDock.binding';
import { useAssistantPromptRequests } from '@jini-ai/admin/shell/lib/assistant-prompt-bus';
import type { KitChatPaneProps } from '@jini-ai/admin/react/kit';
import { DockHeader } from '@jini-ai/admin/shell/components/AssistantDock/DockHeader';
import { DockHeaderTip } from '@jini-ai/admin/shell/components/AssistantDock/DockHeaderTip';
import { emptyComposerCapabilityProjection } from '@jini-ai/admin/screens/plugins/composer-capabilities';
import { interpolate } from '@jini-ai/core/text';
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import { conversationTitleForDisplay, formatActivityClock, isTerminalRunStatus, type ChatMessage } from '@jini-ai/chat/core';
import { citationLabel } from '../workspace-citations.ts';
import { useSavedFiles, type SavedFileActions } from './run-files';
import { useCitationChips } from './citation-hooks';
import { useSwitchOff } from './switched-on-hooks';
import { switchedOn, type SwitchedOn } from '../switched-on.ts';
import {
  RunFileActionsContext, ApprovalCard, ChatSettingsDialog, ConversationTitle, JiniChatProvider, ChatSurfacesProvider, createDaemonAttachmentUploader,
  createExtEventRendererRegistry, useChatSettingsDialog, useT, type ChatSurfaces,
} from '@jini-ai/chat/react';
import { ChatPane, type ChatPaneProps, type UseChatPaneOptions } from '@jini-ai/chat/react/chat-pane';
import { RemixIcon } from '@jini-ai/ui';
import { startVisibleInterval } from '@jini-ai/ui/visible-interval';
import { Button } from '@jini-ai/ui-kit/react';
import { buildA2uiCatalogFromRegistry } from '@jini-ai/ui/a2ui';
import '@jini-ai/chat/react/styles/chat-settings.css';
import { InlineConfirmation, ToolConfirmationCard } from './tool-confirmation';
import { useConfirmationOffer } from './approval-hooks';
import { useSavedFileActions, QueueRecoverySlot, useDockQueueRecovery, bindScopedThread, type AppChatLinks, useAppLinks, useCreationChat, useDockPreferences, useEngineSelection, useFullDockTitleTooltip, useNewChatAction, useScopedChatPane, useScopedTransport, usePermissionAwareRuntimeAccess, ToolRetrySlot, useToolRetryControl, useToolRetrySender, type SendPreviewRepair } from './hooks';
import { useChatBehavior, useStopChatOnExit } from './behavior/hooks';
import { createRuntimeAccess } from './runtime-inventory';
import { UnsupportedAgents } from './unsupported-agents';
import { isDesktop, createNativeFolderPickerDeps, useScopedFolderDrop } from './folders';
import { useTurnProgress, guideNames } from './turn-progress';
import { RetryTurnSlot, useRetryTurn, type RetryTurn } from './retry-turn';
import { LargeInsertSlot, useLargeInsert } from './large-insert.hooks';

export type AssistantDockProps = {
  app?: { id: string; name: string }; open: boolean; close: () => void;
  /** The page names an app that is still loading, so this dock is about to be replaced by that app's. */
  findingApp?: boolean;
  /** The full-screen Chat page: `close` then means "back to the side panel" and there is no X. */
  page?: boolean;
  onTerminalAction: (event: Extract<WindowEvent, { type: 'terminal' }>) => void;
  onResult?: (kind: 'app' | 'workspace', data: string) => void; onSettled?: () => void;
  draftTarget?: DraftTarget;
  repairSender?: { current: SendPreviewRepair | null };
  /** Dashboard only: the apps whose recent chats it lists, and how to open one. */
  appChats?: AppChatLinks;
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

const DockHost = createContext<{
  ports: ChatDockPorts;
  title: string; appId?: string; open: boolean; close: () => void; page: boolean;
  chats: ReturnType<ReturnType<typeof bindScopedThread>>;
  preferences: ReturnType<typeof useDockPreferences>;
  behavior: ReturnType<typeof useChatBehavior>;
  engine: ReturnType<typeof useEngineSelection>; byokConnected: boolean;
  transport: ReturnType<typeof useScopedTransport>;
  links: ReturnType<typeof useAppLinks>['links'];
  approvals: ReturnType<typeof useConfirmationOffer>;
  draftTarget?: DraftTarget;
  repairSender?: { current: SendPreviewRepair | null };
} | null>(null);

function useDockHost() {
  const host = useContext(DockHost);
  if (!host) throw new Error('The assistant dock needs its Jenzi host.');
  return host;
}

function useDockChatPane(options: UseChatPaneOptions) {
  const { appId, repairSender, draftTarget, chats, engine } = useDockHost();
  const pane = useLargeInsert(useScopedChatPane(appId, options, engine.waitForSave, repairSender, chats.opening, draftTarget));
  useRetryTurn(pane, { appId, thread: chats.activeId, waitForSave: engine.waitForSave });
  // A saved unsupported selection must not silently become Jini's first available alternative.
  // A deliberate click can choose that alternative even when normalization would treat it as an echo.
  const currentPane = engine.unavailable ? { ...pane, selectedAgent: undefined, selection: { agentId: '' },
    setSelection: engine.handleLocalCliSelectionChange, canSend: false, sendBlocker: 'agent-unavailable' as const } : pane;
  useToolRetrySender(currentPane, options.runContext, engine.waitForSave);
  return currentPane;
}

/** New chat lives beside the title, which Jini renders from its own slot; the failure alert sits below the header. */
const NewChat = createContext<() => void>(() => {});

function ChatHeaderAlerts({ failed, restart }: { failed: boolean; restart: boolean }) {
  return <>
    {failed && <div className="jenzi-chat-notice" role="alert">Couldn’t open a new chat. Try again.</div>}
    {restart && <div className="jenzi-chat-notice" role="status">The server is older than this window. Restart Jenzi to open creation chats. You can keep chatting here.</div>}
  </>;
}

function AppResultLink({ message }: { message: ChatMessage }) {
  const { chats, ports, links } = useDockHost();
  if (message.role !== 'assistant') return null;
  const link = links.find(item => item.threadId === chats.activeId && item.replyId === message.id);
  if (!link) return null;
  return <a className="jenzi-app-link" href={link.route} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    ports.openAppLink(link.route);
  }}>Open {link.label}</a>;
}

function CitationChips({ message, files }: { message: ChatMessage; files: SavedFileActions }) {
  const { appId, ports, chats } = useDockHost();
  useSavedFiles(files, message, appId, chats.activeId, ports);
  const links = useCitationChips(message, appId, ports.invoke);
  if (!appId || !links.length) return null;
  return <div className="jenzi-code-chips">{links.map((link, index) =>
    <button type="button" key={index} title={link.path} onClick={() => ports.openCode(appId, link)}>{citationLabel(link)}</button>)}</div>;
}

function SwitchedOnNotice({ plugin }: { plugin: SwitchedOn }) {
  const { ports } = useDockHost();
  const { state, switchOff } = useSwitchOff(ports.invoke, plugin);
  return <div className="jenzi-chat-retry">
    <span role="status">{state === 'off' ? `Switched off ${plugin.name}.` :
      state === 'failed' ? `Couldn’t switch off ${plugin.name}.` : `Switched on ${plugin.name}.`}</span>
    {state !== 'off' && state !== 'checking' && <Button variant="secondary" agentHandle={false} disabled={state === 'busy'} onPress={switchOff}>Switch off</Button>}
  </div>;
}

function SwitchedOnNotices({ message }: { message: ChatMessage }) {
  if (message.role !== 'assistant') return null;
  return <>{switchedOn(message.events ?? []).map(plugin =>
    <SwitchedOnNotice key={`${plugin.family}:${plugin.id}`} plugin={plugin} />)}</>;
}

/** Read from the saved reply events, so it is still there after a reload. */
function ReplyLimitNotice({ message, code }: { message: ChatMessage; code: string }) {
  const notice = message.events?.find(event => event.kind === 'status' && event.code === code);
  return notice?.kind === 'status' ? <div className="jenzi-chat-retry"><span role="status">{notice.label}</span></div> : null;
}

function RetryTurnNotice({ turn }: { turn: RetryTurn }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return <div className="jenzi-chat-retry">
    <span role="status">{failed ? 'Couldn’t retry. Check the selected runtime.' :
      turn.notStarted ? 'Your message was not sent.' : 'The last reply did not finish.'}</span>
    <Button variant="secondary" agentHandle={false} disabled={busy} onPress={() => {
      setBusy(true);
      setFailed(false);
      void turn.run().catch(() => setFailed(true)).finally(() => setBusy(false));
    }}>Retry</Button>
  </div>;
}

function TurnTimer({ startedAt }: { startedAt: number }) {
  // Jini's activity clock restarts for each tool. Anchor the whole reply once, including time before reattachment.
  const [origin] = useState(() => performance.now() - Math.max(0, Date.now() - startedAt));
  const [seconds, setSeconds] = useState(() => Math.floor((performance.now() - origin) / 1000));
  useEffect(() => {
    const tick = () => setSeconds(Math.floor((performance.now() - origin) / 1000));
    return startVisibleInterval({ tick, periodMs: 1000 });
  }, [origin]);
  return <div className="jenzi-turn-total" role="timer" aria-label="Total time">
    Total time {formatActivityClock({ totalSeconds: seconds })}
  </div>;
}

/** A short count beside the reply time; hover or keyboard focus reads out the names. */
function TurnGuides({ guides }: { guides: string }) {
  const used = guideNames(guides);
  const count = used.length === 1 ? '1 guide' : `${used.length} guides`;
  const names = used.map(({ name }) => name).join(', ');
  return <button type="button" className="jenzi-turn-guides jini-tooltip" data-tooltip={names}
    data-tooltip-placement="top" aria-label={`${count}: ${names}`}>{count}</button>;
}

// Rotating composer examples. Each one must stay something the assistant can really do.
const lobbyExamples = ['Make me a grocery list app', 'Build a habit tracker for my phone',
  'Make a simple web page for my bakery', 'What apps do I have?'];
const appExamples = ['Change the main color to dark green', 'Add a search box to the list',
  'Add a settings screen', 'Make it look good on a small screen'];

function ScopedChatPane({ composerHandle, ...props }: Omit<ChatPaneProps, 'composerHandle'> &
  Pick<KitChatPaneProps, 'composerHandle'>) {
  const { appId, chats, engine, ports, approvals } = useDockHost();
  const queue = useDockQueueRecovery();
  const toolRetry = useToolRetryControl();
  const t = useT();
  const [retry, setRetry] = useState<RetryTurn | null>(null);
  const paneAnchor = useRef<HTMLDivElement>(null);
  const disabled = props.disabled || !!chats.opening || !!engine.unavailable;
  const { update, progress, activeReply } = useTurnProgress(props);
  const startedAt = activeReply?.startedAt ?? activeReply?.createdAt;
  const { guides } = progress;
  const timed = activeReply && startedAt !== undefined && Number.isFinite(startedAt);
  const footer = <>{props.footer}
    {!disabled && (queue.retryTurn || queue.continueQueue) && <div className="jenzi-chat-retry">
      {queue.retryTurn && <Button variant="secondary" agentHandle={false} onPress={queue.retryTurn}>{t('Retry turn')}</Button>}
      {queue.continueQueue && <Button variant="secondary" agentHandle={false} onPress={queue.continueQueue}>{t('Continue queue')}</Button>}
    </div>}
    <div ref={paneAnchor} hidden />
    {!chats.opening && (timed || guides) && <div className="jenzi-turn-line">
      {timed && <TurnTimer key={`${props.conversationId}:${activeReply.id}`} startedAt={startedAt} />}
      {guides && <TurnGuides guides={guides} />}
    </div>}
  </>;
  const files = useSavedFileActions(appId, chats.activeId);
  const actions = useCallback((message: ChatMessage) => <>
    {props.renderMessageActions?.(message)}<AppResultLink message={message} /><CitationChips message={message} files={files} />
    <SwitchedOnNotices message={message} />
    <ReplyLimitNotice message={message} code={historyOmittedCode} /><ReplyLimitNotice message={message} code={replyCutCode} />
  </>, [props.renderMessageActions, files]);
  const header = <>{props.header}
    {approvals.documents.map(offer => <InlineConfirmation key={offer.token} {...offer}
      transport={ports} onClose={() => approvals.close(offer.token)} />)}
    {engine.unavailable && <div role="alert">{engine.unavailable.name} is not supported yet. {engine.unavailable.reason} </div>}
    {engine.executionConfig.mode === 'local-cli' && !!engine.blocked.length &&
      <UnsupportedAgents rows={engine.blocked} createPortal={ports.createPortal} />}
    {toolRetry.error && <div role="alert">{toolRetry.error}</div>}
    {!disabled && retry && <RetryTurnNotice key={retry.replyId} turn={retry} />}
  </>;
  return <QueueRecoverySlot.Provider value={queue.publish}><RetryTurnSlot.Provider value={disabled || !engine.configLoaded ? null : setRetry}>
    <ToolRetrySlot.Provider value={toolRetry.sender}><LargeInsertSlot.Provider value={paneAnchor}>
      {/* Jini's "Set up" row opens its own /admin settings page; Jenzi's key form is on its AI agent tab. */}
      <RunFileActionsContext.Provider value={files}>
      <ChatPane {...props} composerHandle={composerHandle as ChatPaneProps['composerHandle']} header={header} footer={footer} onMessagesChange={update}
        onConfigureApi={ports.openApiKeySettings}
        className={chats.opening ? [props.className, 'jenzi-chat-opening'].filter(Boolean).join(' ') : props.className}
        approvalCardsByMessageId={approvals.cards} attachmentDescription={attachmentHint} onRetryToolCall={toolRetry.onRetryToolCall}
        renderMessageActions={actions} disabled={disabled} useChatPaneHook={useDockChatPane}
        placeholders={disabled ? undefined : appId ? appExamples : lobbyExamples} />
      </RunFileActionsContext.Provider>
    </LargeInsertSlot.Provider></ToolRetrySlot.Provider>
  </RetryTurnSlot.Provider></QueueRecoverySlot.Provider>;
}

function DockTitle({ displayTitle, ...props }: Parameters<typeof ConversationTitle>[0]) {
  const { appId, title } = useDockHost();
  // The header has no scope name; an app's chat says which app it is in the hover text.
  const full = appId ? `${title} - ${displayTitle}` : displayTitle;
  const ref = useFullDockTitleTooltip(full);
  const newChat = useContext(NewChat);
  return <>
    <span ref={ref} className="jenzi-assistant-pill" title={full}>
      <ConversationTitle {...props} displayTitle={displayTitle} />
    </span>
    <DockHeaderTip label="New chat"><button type="button" className="jini-assistant-dock-icon-button"
      aria-label="New chat" title="" onClick={newChat}><RemixIcon name="add-line" size={18} /></button></DockHeaderTip>
  </>;
}

export function bindChatDock(ports: ChatDockPorts) {
  const { launchOptions, nativeLaunchOptions, hasNativeSubagents } = ports.execution;
  const runtimeAccess = createRuntimeAccess(ports.invoke);
  const nativeFolderPickerDeps = createNativeFolderPickerDeps(ports);
  const useScopedThread = bindScopedThread(ports);

  const uploadToDaemon = createDaemonAttachmentUploader({ baseUrl: '' }, {
    maxAttachmentBytes: Number.MAX_SAFE_INTEGER, maxAttachmentCount: Number.MAX_SAFE_INTEGER, maxBatchBytes: Number.MAX_SAFE_INTEGER,
  });

  /** Reject an unusable selection before staging any of its files. */
  const upload: typeof uploadToDaemon = async (files, options) => {
    for (const file of files) {
      options?.signal?.throwIfAborted();
      if (attachmentImageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) continue;
      if (!attachmentKind(new Uint8Array(await file.arrayBuffer()))) {
        throw new Error(`${file.name}: ${attachmentHint}`);
      }
    }
    return uploadToDaemon(files, options);
  };

  const permissionRows = (granted: NativeCapabilities) => Object.entries(granted).map(([key, enabled]) => {
    const [label, description] = permissionLabels[key as keyof typeof permissionLabels];
    return { key, enabled, label, description };
  });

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
              : key === 'Ask the assistant to do something…' ? 'Message Jenzi…'
              : key === 'Hello! Ask me to help with your site.' ? (appId ? `What should we change in ${title}?` : 'How can I help?') : key };
        },
        useChatDisplayPreferences: () => useDockHost().preferences.display,
        useChatAgentPlugins: () => useDockHost().preferences.plugins,
        useAssistantRuntimePreferences: () => useDockHost().preferences.runtime,
        useChatSettingsDialog,
        useDockAgentPermissions: ({ openSettings }) => {
          const { engine, preferences, behavior } = useDockHost();
          if (engine.executionConfig.mode === 'byok') {
            return { enabled: false, canEdit: false, onChange: noop, nativeToolPolicy: undefined, capabilities: [],
              unavailableReason: 'Hosted models can use Jenzi tools, not native CLI permissions.', onMoreSettings: openSettings };
          }
          const { value, busy, error, onChange } = behavior.permissions;
          const granted = value ?? nativeLaunchOptions.nativeCapabilities;
          return { enabled: Object.values(granted).every(Boolean), canEdit: true, busy, error, onChange,
            nativeToolPolicy: launchOptions(preferences.runtime.preferences.preferSubagents, engine.selected?.id, engine.selected, granted),
            capabilities: permissionRows(granted), onMoreSettings: openSettings };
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
            iconId: ports.execution.providerIconId(byok.providerId), models: [] }, handleByokModelChange: noop };
        },
        useLocalCliSelectionSeam: () => useDockHost().engine,
        useChatsSeam: () => useDockHost().chats,
        useAssistantTransport: () => useDockHost().transport,
        useAttachmentUploaderSeam: () => upload,
        useAttachmentValidatorSeam: () => async () => [],
        useSkillInstall: () => ({ pending: null, busy: false, error: null, cancel: noop, confirm: noop, proposeFiles: async () => {}, fail: noop }),
        useRuntimeAccess: () => usePermissionAwareRuntimeAccess(runtimeAccess),
        useAgentsPlaceholder: () => undefined,
        useComposerCapabilitiesSeam: () => capabilities,
        useDiscoverySelect: () => async () => {},
        useComposerVoiceInput: ports.voice.useComposerVoiceInput,
        useAssistantPromptRequests: composerHandle => {
          const { open, behavior } = useDockHost();
          useAssistantPromptRequests(composerHandle);
          useStopChatOnExit({ open, on: behavior.stopOnExit.on,
            composerHandle: composerHandle as NonNullable<ChatPaneProps['composerHandle']> });
        },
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
          detectLocalAgents: async () => runtimeAccess.current().runnable.map(agent => ({ ...agent, label: agent.name, installed: agent.available })),
        }),
        selectedAgentWarning: ({ mode, agentId }) => {
          const agent = runtimeAccess.current().runnable.find(({ id }) => id === agentId);
          return mode === 'local-cli' && agent?.authStatus === 'missing' ? `Sign in to ${agent.name} to start a turn.` : null;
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
        JiniChatProvider, ConversationTitle: DockTitle,
        ChatSettingsDialog: props => {
          const { behavior, preferences } = useDockHost();
          // `permissions` already reaches the dialog through the dock's port; the saved switches must not replace it.
          const { permissions: _saved, ...switches } = behavior;
          // Jenzi has both a `subagents` permission and a multiple-agents preference. Without this, Jini's dialog
          // turns the permission row into its own switch whenever the preference is not passed.
          return <ChatSettingsDialog {...props} {...switches} keepSubagentsRow
            multipleAgents={hasNativeSubagents ? preferences.multipleAgents : undefined} />;
        },
        DockCleanupHeader: ({ chatCleanup: _cleanup, ChatCleanupSelectionActions: _actions, ...header }) => {
          const host = useDockHost();
          const { openCreation, restart } = useCreationChat(host.appId, host.ports);
          const { start, failed } = useNewChatAction(host.chats);
          return <NewChat.Provider value={start}>
            {host.chats.opening
              ? <div className="jini-chat-pane__header" role="status">{host.chats.opening}</div>
              : <DockHeader {...header} runtime={header.runtime && { ...header.runtime,
                visible: { ...header.runtime.visible, preferSubagents: false } }}
                additionalSettingsMenuSections={[...header.additionalSettingsMenuSections ?? [], ...openCreation
                  ? [{ key: 'jenzi-creation-chat', items: [{ key: 'open', label: 'Open creation chat', onSelect: openCreation }] }] : []]}
                conversationTools={null} />}
            <div className="jenzi-dock-actions">
              {host.page
                ? <DockHeaderTip label="Back to side panel"><button type="button" className="jini-assistant-dock-icon-button"
                    aria-label="Back to side panel" onClick={host.close}><RemixIcon name="layout-right-line" size={18} /></button></DockHeaderTip>
                : <DockHeaderTip label="Close assistant"><button type="button" className="jini-assistant-dock-icon-button"
                    aria-label="Close assistant" onClick={host.close}><RemixIcon name="close-line" size={18} /></button></DockHeaderTip>}
            </div>
            <ChatHeaderAlerts failed={failed} restart={restart} />
          </NewChat.Provider>;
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
        useWiredAssistantSubagentsSettings: () => ({ tooltipKey: null }),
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
  return function AssistantDock({ app, findingApp = false, open, close, page = false, onResult, onSettled, onTerminalAction, repairSender, draftTarget, appChats }: AssistantDockProps) {
    const thread = useScopedThread(app?.id, appChats, open);
    const chats = findingApp ? { ...thread, opening: 'Restoring chat…' } : thread;
    const preferences = useDockPreferences(ports.invoke, open);
    const behavior = useChatBehavior(ports.invoke);
    const engine = useEngineSelection(ports.execution, runtimeAccess);
    const byokConnected = ports.execution.useCredentialConnected(engine.executionConfig, engine.setExecutionConfig);
    const approvals = useConfirmationOffer(ports, app?.id, open && !chats.opening);
    const { links, onAppLink } = useAppLinks();
    const transport = useScopedTransport({ ports, config: { appId: app?.id, chats, executionMode: engine.executionConfig.mode, configLoaded: engine.configLoaded,
      runtimeAccess, unsupportedReason: engine.unavailable?.reason,
      replyLength: preferences.runtime.preferences.replyLength,
      onResult, onSettled, onConfirmation: approvals.onConfirmation, onTerminalAction, onAppLink } });
    return <DockHost.Provider value={{ ports, title: app?.name ?? 'Assistant', appId: app?.id, open, close, page, chats, preferences, behavior, engine, transport, byokConnected, repairSender, draftTarget, approvals, links }}>
      <ChatSurfacesProvider surfaces={surfaces}>
        <BoundAssistantDock principalId="jenzi-operator" query={null} useConversationDeepLink={noop} />
        {!!approvals.pending.length && ports.createPortal(
          <section className="jenzi-app-reviews" aria-label="Pending approvals">
            <strong>{app?.name ?? 'Jenzi'}</strong>
            {approvals.pending.map(({ offer, choice }) => choice
              ? <ApprovalCard key={choice.card.id} {...choice} />
              : <ToolConfirmationCard key={offer.token} {...offer} inline transport={ports}
                  onClose={() => approvals.close(offer.token)} />)}
          </section>, document.body)}
      </ChatSurfacesProvider>
    </DockHost.Provider>;
  };
}
