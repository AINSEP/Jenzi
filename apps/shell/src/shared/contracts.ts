import type { ChatOperations, EngineSelection, PreviewRepairIntent } from '../../composition/chat-contract.ts';
export { opencodeEngineId, type AgentInventory, type EngineId, type EngineSelection, type WindowEvent } from '../../composition/chat-contract.ts';
import type { AndroidPhoneInput, AndroidPhoneResult, PhoneControl, PhoneControlResult, PreviewView, PreviewRuntimeReport, PreviewReportResult, PreviewShownResult, ExpoDownloadStatus, ExpoDownloadAction } from '../../composition/preview-contract.ts';
export { buildCheck } from '../../composition/preview-contract.ts';
export type { ActiveLinkedExport, BuiltPreview, PreviewView, PreviewArtifact, PreviewBuildStatus, PreviewObservation, PreviewRuntimeReport, PreviewStatus, PreviewRepairState } from '../../composition/preview-contract.ts';
import type { AppPlatform, AppSummary } from '../../composition/app-catalog.ts';
export { appByRoute, appFaces, facesManifestPath, FacesManifestError, hasReactWeb, summaryFaces, appIdPattern, appKind, appKindLabels, appPlatforms, inSourceRoots, platformFaces, reactSources, sourceLayout, sourceLayouts, type AppFaces, type AppKind, type AppPlatform, type AppSummary, type SourceLayout } from '../../composition/app-catalog.ts';
import type { CloudflareConnection, CloudflarePlan, CloudflareStatus, ShippingBackupPort, ShippingConnectionsPort as ShippingPort } from '../composition/slices/shipping';
import type { AgentPluginFile, AgentPluginFileInput, AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginToolRow, PluginPackage, PluginSummary } from '../composition/add-ons';
import type { AppBackendStatus } from '../../server/composition/slices/app-backend.ts';
import type { AppAdminSection } from './shell-pages.ts';
import type { AdminTrashPageDto, AdminTrashRestoreReportDto } from '@jini-ai/core/contracts/site/cms-trash';
import type { TrashPurgeReport } from '../composition/slices/trash';
import type { ReversibleChange } from './reverse-changes.ts';
import type { DesignOperations } from './design.ts';
import type { RevisionToken } from '@jini-ai/vibecoding/core';
import type { Board } from '../../../../examples/linked-task-list/core/types.ts';
import type { PageContext } from './shell-pages.ts';
import type { AppearanceSettings, AppearanceState, PackageManifest, ThemePackageUpload } from '../../server/composition/slices/appearance.ts';
import type { SecretMetadata } from '../../server/composition/slices/secrets.ts';
import type { MemorySnapshot } from '../../server/composition/observability.ts';

import type { AppTestOutcome } from '../features/workspace/ports.ts';
export type { AppTestOutcome };

export type Files = Record<string, string>;
export type Assets = Record<string, { sha256: string; size: number }>;
export type FileWrite = { path: string; content: string };
const sourcePath = /^(?:src\/|(?:apps\/)?(?:web|mobile)\/src\/|(?:packages\/)?core\/)(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]s|[jt]sx|vue|css|json|svg)$/;
// Tests and server modules are project source independent of either client face.
// Accept code and helpers, never credential files, package metadata or generated trees.
const projectModule = /^(?:__tests__|server)\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]s|[jt]sx)$/;
// An extension is matched in either case; names and folders keep theirs.
const lowerExtension = (path: string) => path.replace(/\.[^./]+$/, extension => extension.toLowerCase());
export function isProjectModule(path: string) {
  return projectModule.test(lowerExtension(path)) && !/\/(?:node_modules|dist|build|out|coverage)\//i.test(path);
}
// Expo's own project files (owner 2026-12-16: Expo decides): app config, entry, expo-router routes under app/ with
// their (group), [param], [...rest] and +special names, and legacy text assets.
const expoConfig = /^(?:app\.json|eas\.json|package\.json|index\.[jt]sx?|babel\.config\.js)$/;
const routeDirectory = /^(?:\([\w-]+\)|\[(?:\.\.\.)?[\w-]+\]|[\w-]+)$/;
const routeFile = /^(?:\[(?:\.\.\.)?[\w-]+\]|\+?[\w-]+)(?:\.[\w-]+)*\.(?:jsx?|tsx?|css|json)$/;
const assetFile = /^[\w@-]+(?:\.[\w-]+)*\.(?:svg|json|txt|md|csv|html|css)$/;
/** An Expo project path for this layout: faces apps keep the phone project in mobile/, single-face apps at the root. */
export function isExpoProjectPath(path: string, layout: 'src' | 'faces') {
  const prefix = layout === 'faces' ? 'mobile/' : '';
  if (!path.startsWith(prefix)) return false;
  const [top, ...rest] = path.slice(prefix.length).split('/');
  if (!rest.length) return expoConfig.test(top!);
  const file = lowerExtension(rest.pop()!);
  if (top === 'app') return rest.every(segment => routeDirectory.test(segment)) && routeFile.test(file);
  return top === 'assets' && rest.every(segment => /^[\w-]+$/.test(segment)) && assetFile.test(file);
}
// Match Jini's canonical relative path ceiling for editing, navigation and the saved snapshot.
export const maxSourcePathLength = 200;
export function isEditableSourcePath(path: string) {
  return path.length <= maxSourcePathLength && (sourcePath.test(lowerExtension(path)) || isExpoProjectPath(path, 'faces') || isExpoProjectPath(path, 'src')
    || path === 'apps/mobile/app.json' || path === 'apps/mobile/eas.json' || path === 'web/index.html' || path === 'apps/web/index.html' || isProjectModule(path))
    && !path.split('/').some((segment) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment));
}

export function isAssetLocation(path: string) {
  return /^(?:(?:apps\/)?(?:web|mobile)\/)?assets\//.test(path);
}

export function isProtectedWorkspaceAssetSegment(segment: string) {
  return segment.startsWith('.') || /^(?:node_modules|app_modules|dist|build|out|coverage)$/i.test(segment);
}

export function isBinaryAssetPath(path: string) {
  return isAssetLocation(path)
    && path.split('/').every(segment => segment && !isProtectedWorkspaceAssetSegment(segment) &&
      !/[. ]$/.test(segment) &&
      !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment))
    && !/[<>:"|?*\\\u0000-\u001f\u007f]/.test(path);
}

export type SkippedFile = { path: string; reason: string };

export type WorkspaceSource = {
  skipped?: SkippedFile[];
  assets?: Assets;
  canRemoveAddedFace?: boolean;
  files: Files;
  platform: AppPlatform;
  revision: RevisionToken;
  changes: { path: string; before: string | null; after: string | null }[];
};

/** Compare bounded project snapshots, including native creates, edits and removals. */
export function changedFiles(before: Files, after: Files): WorkspaceSource['changes'] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((path) =>
    before[path] === after[path] ? [] : [{ path, before: before[path] ?? null, after: after[path] ?? null }]);
}

export type WorkspaceTurn = {
  turnId: string; at: string; changes: (ReversibleChange & { interleaved?: true; unverified?: true })[];
  undone?: boolean; binaryEdit?: true; untrackedNativeEdit?: true; version?: 2; previewRepair?: true;
};
export type WorkspaceUndo = {
  conflicts: string[]; needsDelete: string[]; workspace?: WorkspaceSource;
  confirmationRequired?: string[]; confirmationToken?: string; warning?: string;
};
export const binaryUndoMessage = "Can't undo: this turn changed a binary file.";
export const unverifiedUndoTitle = 'Undo unverified changes?';
export const unverifiedUndoDescription = 'These files will go back to how they were before the AI turn. Any save you made to them during the turn will be lost. Files created during the turn are kept.';

export type WorkspaceSnapshot = WorkspaceSource & {
  preview: string | null;
};
export const phonePreviewOperation = 'workspace.phone_preview';
export type PhonePreviewStatus = 'pending' | 'ready' | 'stopped' | 'sdk-required';
export type AgentReply = { text: string; workspace?: WorkspaceSource; app?: AppSummary; error?: string; errorId?: string };
export type LocalAccessSession = { mode: 'open' } | { mode: 'locked'; mcpToken: string };
export type MemoryStop = { id: string; token: string };
type ExpoBuildStarted = { buildId: string; url: string; startedAt: string;
  platform: 'android' | 'ios'; profile: 'development' | 'preview' | 'production' };
export type Operations = DesignOperations & ChatOperations & {
  'settings.storage_retention.get': { input: Record<string, never>; output: StorageRetention };
  'settings.storage_retention.set': { input: StorageRetention; output: StorageRetention };
  'settings.chat_edits.get': { input: Record<string, never>; output: { enabled: boolean } };
  'settings.chat_edits.set': { input: { enabled: boolean; previous: boolean }; output: { enabled: boolean } };
  'settings.local_access.get': { input: Record<string, never>; output: { mode: 'open' | 'locked' } };
  'settings.local_access.session': { input: Record<string, never>; output: LocalAccessSession };
  'settings.local_access.set': { input: { mode: 'locked' }; output: LocalAccessSession };
  'observability.memory': { input: { panelOpen?: boolean }; output: { available: boolean; snapshot?: MemorySnapshot; stop?: MemoryStop } };
  'observability.memory_stop': { input: MemoryStop; output: Record<string, never> };
  'observability.status': { input: Record<string, never>; output: { enabled: boolean; serviceName: string | null; canSendTestError: boolean; exportEnabled: boolean; capturing: boolean } };
  'plugins.list': { input: Record<string, never>; output: { plugins: PluginSummary[] } };
  'plugins.install': { input: { path: string } | { confirmed: true; upload: PluginPackage }; output: PluginSummary };
  'plugins.enable': { input: { id: string }; output: PluginSummary };
  'plugins.disable': { input: { id: string }; output: PluginSummary };
  'plugins.remove': { input: { id: string }; output: { id: string; removed: true } };
  'agent_plugins.list': { input: { appId?: string }; output: AgentPluginToolRow[] };
  'agent_plugins.read_skill': { input: AgentPluginSkillInput; output: AgentPluginSkillContent };
  'agent_plugins.read_file': { input: AgentPluginFileInput; output: AgentPluginFile };
  'agent_plugins.install': { input: { path: string } | { zipBase64: string }; output: AgentPluginToolRow[] };
  'agent_plugins.enable': { input: { id: string; appId?: string }; output: AgentPluginToolRow };
  'agent_plugins.disable': { input: { id: string; appId?: string }; output: AgentPluginToolRow };
  'agent_plugins.uninstall': { input: { id: string }; output: { removed: string } };
  'apps.delete': { input: { id: string }; output: object };
  'appearance.get': { input: Record<string, never>; output: AppearanceState };
  'appearance.set': { input: Partial<Omit<AppearanceSettings, 'accent'>> & { accent?: string | null }; output: AppearanceState };
  'appearance.migrate_mode': { input: { mode: AppearanceSettings['mode'] }; output: AppearanceState };
  'appearance.import': { input: { name?: string; css: string } | { package: ThemePackageUpload }; output: AppearanceState };
  'appearance.fonts': { input: { id: string }; output: { fonts: { family: string; weight: string; style: 'normal' | 'italic'; data: string }[] } };
  'appearance.backdrop': { input: { id: string }; output: { backdrop?: { light: string; dark: string } } };
  'appearance.export': { input: Record<string, never>; output: { manifest: PackageManifest; css: string; fonts: Record<string, string>; images?: Record<string, string> } };
  'appearance.remove': { input: { id: string }; output: AppearanceState };
  'secrets.list': { input: Record<string, never>; output: SecretMetadata[] };
  'secrets.save': { input: { id?: string; name?: string; appId?: string; value: string; fields?: { name: string; value: string }[] }
    | { id: string; useForAllApps: true; replaceId?: string }; output: SecretMetadata };
  'secrets.delete': { input: { id: string }; output: object };
  'trash.list': { input: { cursor?: string }; output: AdminTrashPageDto };
  'trash.restore': { input: { items: { entityType: string; entityId: string }[] }; output: AdminTrashRestoreReportDto };
  'trash.purge': { input: { ids: string[] }; output: TrashPurgeReport };
  'apps.list': { input: Record<string, never>; output: AppSummary[] };
  'apps.rename': { input: { id: string; name: string }; output: AppSummary };
  'shipping.connect': { input: { id: string }; output: { href: string } };
  'shipping.verify': { input: { id: string; providerId: string }; output: { verified: true; providerId: string; account: string; repository: string; warning?: string } };
  'shipping.connections': { input: { id: string }; output: Awaited<ReturnType<ShippingPort['listCredentials']>> };
  'shipping.providers': { input: { id: string }; output: Awaited<ReturnType<ShippingPort['listProviders']>> };
  'shipping.credential_save': { input: { id: string; credentialId?: string; providerId?: string; repository?: string };
    output: Awaited<ReturnType<ShippingPort['createCredential']>> };
  'shipping.cloudflare_connection': { input: { id: string }; output: { targets: { id: string; label: string }[];
    connection?: CloudflareConnection; writable: boolean } };
  'shipping.cloudflare_save': { input: { id: string; accountId: string; project: string; revision: number }; output: CloudflareConnection };
  'shipping.download': { input: { id: string; webOnly?: boolean }; output: { url: string; filename: string; revision: string; expiresAt: string; skipped?: SkippedFile[] } };
  'shipping.publish_plan': { input: { id: string; windowId: string; target?: 'cloudflare-pages' }; output: CloudflarePlan | { planId: string; repository: string; revision: string; tip: string; digest: string; url: string } };
  'shipping.publish_status': { input: { id: string; target?: 'cloudflare-pages'; requestId?: string }; output: CloudflareStatus | { published: boolean; live: boolean; revision?: string; url?: string; commit?: string } };
  'shipping.push_plan': { input: { id: string; windowId: string; repo: string; branch?: string }; output: Awaited<ReturnType<ShippingBackupPort['plan']>> };
  'apps.add_face': { input: { id: string; face: 'web' | 'mobile' }; output: WorkspaceSnapshot };
  'apps.remove_added_face': { input: { id: string; revision: RevisionToken }; output: WorkspaceSnapshot };
  'apps.create': { input: { name: string; platform?: AppPlatform; phoneStarter?: boolean }; output: AppSummary };
  'workspace.read': { input: { id: string }; output: Pick<WorkspaceSource, 'files' | 'platform'> };
  'workspace.turns': { input: { id: string }; output: WorkspaceTurn[] };
  'workspace.undo_turn': {
    input: { id: string; turnId: string } & (
      { confirmationToken?: string; decision?: never } | { confirmationToken: string; decision: 'cancel' }
    );
    output: WorkspaceUndo;
  };
  'workspace.read_source': { input: { id: string }; output: WorkspaceSource };
  'workspace.add_code_checks': { input: { id: string; revision: RevisionToken }; output: WorkspaceSource };
  'workspace.check_code': { input: { id: string; revision?: RevisionToken }; output: { ok: boolean; revision: string; output: string } };
  'workspace.backend_status': { input: { id: string }; output: AppBackendStatus };
  'workspace.backend_enable': { input: { id: string }; output: AppBackendStatus };
  'workspace.backend_stop': { input: { id: string }; output: AppBackendStatus };
  'workspace.backend_admin': { input: { id: string; section?: AppAdminSection; entry?: string }; output: { href: string } };
  'workspace.board': { input: { id: string }; output: Board };
  'workspace.save_file': { input: { id: string; path: string; content: string; revision: RevisionToken }; output: WorkspaceSource };
  'workspace.preview': { input: { id: string; viewId?: string }; output: PreviewView };
  'workspace.phone_control': { input: PhoneControl | { id: string; sessionId: string; action: 'stop' }; output: PhoneControlResult };
  'workspace.android_phone': { input: AndroidPhoneInput; output: AndroidPhoneResult };
  'workspace.preview_shown': { input: { id: string; viewId: string; leaseVersion: number; phone?: boolean; visible?: boolean }; output: PreviewShownResult };
  'workspace.preview_errors': { input: { id: string; viewId: string; leaseVersion: number; revision: string; artifactKey: string; report: PreviewRuntimeReport }; output: PreviewReportResult };
  'workspace.preview_repair_state': { input: { id: string; viewId: string; leaseVersion: number; windowId: string; observed?: true }; output: import('../../composition/preview-contract.ts').PreviewRepairState };
  'workspace.expo_download': { input: { id: string; action: ExpoDownloadAction }; output: ExpoDownloadStatus };
  'workspace.write_files': { input: { id: string; files: Files | FileWrite[]; revision: RevisionToken; platform?: AppPlatform }; output: WorkspaceSnapshot };
  'workspace.build': { input: { id: string }; output: PreviewView };
  'workspace.run_tests': { input: { id: string }; output: AppTestOutcome };
  'expo.dev_build': { input: { id: string; acknowledged?: string; platform?: ExpoBuildStarted['platform']; profile?: ExpoBuildStarted['profile'] }; output: ExpoBuildStarted };
  'expo.dev_build_usage': { input: { id: string }; output: { used: number; pending?: string; hasTests: boolean } };
  'expo.dev_build_status': { input: { id: string }; output: { started: false } | (ExpoBuildStarted & { started: true; status: string; installUrl?: string }) };
  'workspace.refresh_preview': { input: { id: string }; output: PreviewView };
  'workspace.offline_todo': { input: { id: string }; output: WorkspaceSnapshot };
  'agent.reply': { input: { id?: string; selection: EngineSelection; prompt: string; threadId?: string; message?: string; previousReplyId?: string; replyId?: string; preferSubagents?: boolean; folders?: string[]; windowId?: string; windowEvents?: true; pageContext?: PageContext; previewRepair?: PreviewRepairIntent }; output: AgentReply };
};
export type Invoke = <K extends keyof Operations>(
  tool: K, input: Operations[K]['input'], signal?: AbortSignal,
) => Promise<Operations[K]['output']>;

/** The local store follows a managed project, independently of its renderer.
 * Linked projects still use their own backend and invalid face manifests need repair first. */
export function supportsLocalAppBackend(app: Pick<AppSummary, 'platform' | 'facesError'>) {
  return !app.facesError && app.platform !== 'linked';
}

export type StorageRetention = { enabled: boolean; days: number };
