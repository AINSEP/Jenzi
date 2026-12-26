// jini-first: glue — the host's AdminKit bindings. Jini states the contract and each host supplies it.
import { createElement, lazy, Suspense, type ComponentProps, type ReactNode } from 'react';
import { AdminKitProvider, type AdminFileTreeProps, type AdminKitInput } from '@jini-ai/admin/react/kit';
import { useAgentPluginFileTree } from '@jini-ai/admin/agent-plugins/react';
import { adminSurfaceActionResponse, adminSurfaceFrameAttributes, adminSurfaceInitMessage, adminSurfaceThemeMessage,
  createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize, readAdminSurfaceTheme,
  validateAdminSurfaceMessage } from '@jini-ai/agent-plugins/admin-surfaces';
import { parse5SourceRanges } from '@jini-ai/canvas/adapters/parse5';
import { findEditorBlockOpening, isEditorSourceError } from '@jini-ai/canvas/html-editor';
import { createAgentInventorySnapshot } from '@jini-ai/chat/browser/agent-inventory';
import { conversationTitleForDisplay, CREDENTIAL_CARD_GUIDANCE, deriveConversationTitle, isTerminalRunStatus,
  SECRET_REDACTED_NOTICE } from '@jini-ai/chat/core';
import { A2uiSurfaceCard, ChatPane, ChatSettingsDialog, ChatSettingsSegmented, createAssistantChatsClient,
  createDaemonAttachmentUploader, createExtEventRendererRegistry, createLastConversationStore, createMidRunMessagePoster,
  createTypedAnswerPoster, JiniChatProvider, MCP_UI_EXT_EVENT_NAME, McpUiSurfaceCard, mcpUiSurfaceSlotKey,
  MID_RUN_USER_MESSAGE_EXT_EVENT_NAME, midRunUserMessageSlotKey, resolveChatPaneSelection, useFabPosition,
  useT as useChatT } from '@jini-ai/chat/react';
import { createA2uiActionPoster, createChatAttachmentValidator, createConditionalHistoryRead } from '@jini-ai/chat/transports/http';
import { isProviderSettingRequired } from '@jini-ai/plugins/host';
import { CodeWithLines, CodeWrapToggle, createBrowserViewerClipboard, createExecutionHttpAdapter,
  DEFAULT_NOTIFICATIONS_PREFERENCES, FileDropzone, FileTree, findActiveTab, folderPathsFromDataTransfer, I18nProvider, Icon,
  nextConfigForAgentModel, nextConfigForAgentReasoning, nextConfigForAgentSelect, normalizeAccentColor, readableTextColor,
  RemixIcon, requireExecutionResponseData, resolveAccentColor, resolveInitialActiveTabId, resolveSelectedPreset,
  SearchableModelSelect, SETTINGS_DIALOG_DICTIONARIES, SettingsDialogShell, sourceDisplayLabel, Toast, useAgentHandle,
  useCodeWrap, useCopyToClipboard, useExecutionCredential, useFileTree, useI18n, useT, useTabbedDialog,
  useWiredCopyToClipboard } from '@jini-ai/ui';
import { closeLightboxDialog, InfoTip, infoTipBubbleStyle, Lightbox, openLightboxDialog, resolveSelectTriggerLabel, SeeMore,
  Select as WidgetSelect, useDebouncedHtmlPreview, useInfoTip, usePanelPosition, useSelectDropdown } from '@jini-ai/ui/admin-widgets';
import { useCachedLoader, useCursorPages, useFetchMutation, useFetchQuery, useFetchQueryScope, useInvalidate } from '@jini-ai/ui/fetch-query';
import { buildSandboxProxyDataUrl } from '@jini-ai/ui/mcp-ui/surfaces';
import { canAcceptRefresh, createFailureChannel, createStandingDraftLocalBackup, ErrorNotice, hasPermission,
  LOCAL_BACKUP_PRINCIPAL_ID, mergeSaveStates, retryWhileUnreachable, SAVE_DEBOUNCE_MS, standingDraftRecoveryMessage,
  UNREACHABLE_RETRY_DELAYS_MS, useDirtyGuard, useFocusTrap, useSerialWrites, useSettingsSlice, useSettlementGeneration,
  useStandingDraftAutosave } from '@jini-ai/ui/panel-kit';
import { PreviewModalShell } from '@jini-ai/ui/preview-modal-shell';
import { renderMarkdownToSafeHtml } from '@jini-ai/ui/renderers';
import { resolveTabBarTabIndex, TabBar, useTabBarKeyboard } from '@jini-ai/ui/tab-strip';
import { applyAdminTheme, defaultAdminTheme, resolveColorScheme } from '@jini-ai/ui/theme';
import { startVisibleInterval } from '@jini-ai/ui/visible-interval';
import { Badge, Button, ConfirmDialog, Dialog, IconButton, Menu, Notice, SecretInput, Select, Spinner, Switch, Tabs, TextArea,
  TextField, useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import { DockConversationList } from '@jenzi/chat/react';
import { useSchemeHighlighter } from '../features/workspace/hooks';
import '../styles/plugin-files.css';

// The visual HTML editor is heavy and no Jenzi screen opens it, so it loads only if one ever does.
const LazyHtmlEditor = lazy(async () => {
  const { InteractiveHtmlEditor } = await import('@jini-ai/canvas/adapters/grapesjs');
  return { default: InteractiveHtmlEditor };
});
function HtmlEditor(props: ComponentProps<typeof LazyHtmlEditor>) {
  return createElement(Suspense, { fallback: null }, createElement(LazyHtmlEditor, props));
}

function PackageTree(props: AdminFileTreeProps) {
  return createElement(FileTree, { ...props, hooks: { useFileTree } });
}

const useAdminLocale = () => useI18n().locale;

// The provider keeps the first kit it gets, so the component, not the kit value, follows the light or dark mode.
function SchemeCodeWithLines(props: ComponentProps<typeof CodeWithLines>) {
  const highlighter = useSchemeHighlighter();
  return createElement(CodeWithLines, { ...props, highlighter });
}

/** One complete kit for every Jini admin screen. Jini checks all of it when the provider mounts. */
export const adminKit = {
  fileTree: { FileTree: PackageTree },
  components: { Button, IconButton, TextField, TextArea, Select, Switch, Dialog, ConfirmDialog, Tabs, Menu, Notice, Spinner,
    Badge, InfoTip, Lightbox, WidgetSelect, TabBar, HtmlEditor, ErrorNotice, Icon, RemixIcon, Toast, I18nProvider,
    SettingsDialogShell, CodeWithLines: SchemeCodeWithLines, CodeWrapToggle, PreviewModalShell, SecretInput, SeeMore, SearchableModelSelect,
    FileDropzone },
  // `useT` here reads ui's dictionary; chat's own `useT` is bound under `chat` and must stay separate.
  hooks: { useAdminLocale, useAgentHandle, useFocusTrap, useDirtyGuard, useSettlementGeneration, useConfirmController,
    useNativeDialog, useT, useTabBarKeyboard, useSerialWrites, useCodeWrap, useAgentPluginFileTree, useInfoTip,
    usePanelPosition, useSelectDropdown, useTabbedDialog, useCopyToClipboard, useExecutionCredential, useSettingsSlice,
    useStandingDraftAutosave, useWiredCopyToClipboard, useCursorPages, useI18n, useDebouncedHtmlPreview },
  query: { useFetchQuery, useFetchMutation, useInvalidate, useCachedLoader, useFetchQueryScope },
  // Jenzi mounts no Jini media-provider settings.
  mediaProviders: false,
  theme: { applyAdminTheme, resolveColorScheme, defaultAdminTheme },
  values: { isProviderSettingRequired, SETTINGS_DIALOG_DICTIONARIES, DEFAULT_NOTIFICATIONS_PREFERENCES,
    UNREACHABLE_RETRY_DELAYS_MS, LOCAL_BACKUP_PRINCIPAL_ID, buildSandboxProxyDataUrl, openLightboxDialog, closeLightboxDialog,
    resolveTabBarTabIndex, hasPermission, standingDraftRecoveryMessage, createStandingDraftLocalBackup, createFailureChannel,
    resolveInitialActiveTabId, findActiveTab, readableTextColor, canAcceptRefresh, mergeSaveStates, SAVE_DEBOUNCE_MS,
    startVisibleInterval, nextConfigForAgentSelect, nextConfigForAgentModel, nextConfigForAgentReasoning, resolveSelectedPreset,
    createExecutionHttpAdapter, requireExecutionResponseData, retryWhileUnreachable, createBrowserViewerClipboard,
    folderPathsFromDataTransfer,
    findEditorBlockOpening: required => {
      const range = findEditorBlockOpening({ ...required, sourceRanges: parse5SourceRanges });
      // The kit wants the tag as authored, not as a parser would rewrite it.
      return range && { ...range, openingTag: required.html.slice(range.start, range.end) };
    },
    isEditorSourceError, resolveAccentColor, normalizeAccentColor, resolveSelectTriggerLabel, infoTipBubbleStyle,
    renderMarkdownToSafeHtml: (markdown: string) => renderMarkdownToSafeHtml({ markdown }), sourceDisplayLabel,
    adminSurfaceFrameAttributes, readAdminSurfaceTheme, adminSurfaceThemeMessage, adminSurfaceInitMessage,
    adminSurfaceActionResponse, createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize,
    validateAdminSurfaceMessage },
  chat: { useT: useChatT, createMidRunMessagePoster, createTypedAnswerPoster, createA2uiActionPoster, useFabPosition,
    resolveChatPaneSelection, conversationTitleForDisplay, deriveConversationTitle, mcpUiSurfaceSlotKey,
    midRunUserMessageSlotKey, MCP_UI_EXT_EVENT_NAME, MID_RUN_USER_MESSAGE_EXT_EVENT_NAME, SECRET_REDACTED_NOTICE,
    CREDENTIAL_CARD_GUIDANCE, isTerminalRunStatus, createExtEventRendererRegistry, createLastConversationStore,
    createAssistantChatsClient, createAgentInventorySnapshot, createConditionalHistoryRead, createChatAttachmentValidator,
    ChatPane, ChatSettingsDialog, JiniChatProvider, ConversationList: DockConversationList, ChatSettingsSegmented,
    McpUiSurfaceCard, A2uiSurfaceCard, createDaemonAttachmentUploader },
} satisfies AdminKitInput;

/** Mounted once around the whole shell; feature screens read the kit from here. */
export function JenziAdminKit({ children }: { children: ReactNode }) {
  return createElement(AdminKitProvider, { kit: adminKit, children });
}
