import type { PhoneDiagnostics } from './phone-diagnostics.ts';

export type PhoneDevice = {
  id: string; name: string; platform: 'ios' | 'android' | 'unknown'; diagnostics: PhoneDiagnostics;
};
export type PhoneRuntimeUpdate = { type: 'devices'; devices: PhoneDevice[] };
export type PhoneControl = {
  id: string; sessionId: string;
  action: 'reload' | 'devMenu' | 'toggleElementInspector' | 'togglePerformanceMonitor' | 'openDebugger' | 'capture';
  target?: string;
};
export type PhoneControlResult = { screenshot?: string };
export type AndroidPhoneAction =
  | { action: 'list' | 'open' | 'logs' | 'screenshot' | 'disconnect' }
  | { action: 'tap'; x: number; y: number }
  | { action: 'swipe'; x: number; y: number; toX: number; toY: number; durationMs: number }
  | { action: 'type'; text: string };
export type AndroidPhoneInput = AndroidPhoneAction & { id: string; sessionId: string; target?: string };
export type AndroidPhoneResult = {
  devices?: { id: string; name: string; enabled: boolean }[];
  screenshot?: string;
  logs?: string;
  sent?: boolean;
};

export type ReactPreviewArtifact = { key: string; revision: string; html: string };
export type PreviewArtifact = ReactPreviewArtifact | { key: string; revision: string; webUrl: string; nativeCommand?: string };
const faultKinds = ['error', 'unhandledrejection', 'render', 'securitypolicyviolation'] as const;
const reportKinds = [...faultKinds, 'log', 'info', 'warn', 'console.error'] as const;
export type PreviewRuntimeReport = {
  kind: typeof reportKinds[number];
  message: string; stack?: string; at?: string;
};
export type PreviewReportResult = { status: 'accepted' | 'dropped' } | { status: 'retry'; leaseVersion: number };
export const isWebReportKind = (value: unknown): value is PreviewRuntimeReport['kind'] => reportKinds.some(kind => kind === value);
export const isWebFault = (value: PreviewRuntimeReport['kind']) => faultKinds.some(kind => kind === value);
// A rejected build-gated edit never receives a committed revision.
export type PreviewBuildStatus = { revision: string | null; ok: boolean; bundleFailure?: true; error?: string };
export type PreviewObservation = { shownRevision: string | null; runtimeErrors: PreviewRuntimeReport[]; observed: boolean; logs?: PreviewRuntimeReport[] };
export type PreviewStatus = PreviewObservation & {
  phone?: { lastBuild: PreviewBuildStatus | null; lastGood?: string };
  lastBuild: PreviewBuildStatus | null };
/** `needsExpoSdk`: the phone face needs the download. `needsExpoSdkToShow`: this view cannot be built without it. */
export type PreviewView = { artifact: PreviewArtifact | null; skipped?: { path: string; reason: string }[]; error?: string; needsExpoSdk?: true; needsExpoSdkToShow?: true; sourceRevision?: string; leaseVersion?: number;
  assistantPhoneSession?: number; serverOrigin?: string };
/** The one Expo SDK download, shared by Preview and the assistant's phone_qr. */
export type ExpoDownloadStatus = ({ state: 'needed' | 'downloading' | 'installed' } | { state: 'failed'; message: string })
  /** Answers `packages` only: the add-ons this app's starting phone preview is fetching now. */
  & { packages?: string[] };
/** `start` never repeats a failed download, so automatic starts cannot loop. Only `retry` does. `packages` starts nothing. */
export type ExpoDownloadAction = 'status' | 'start' | 'retry' | 'packages';
export type PreviewRepairState = {
  offer?: string;
  diagnostic?: string;
  outcome?: 'running' | 'stopped' | 'unverified';
};

export type PreviewPlatform = 'react' | 'vue' | 'expo' | 'linked';
export type PreviewRevision = { readonly revisionId: string; readonly generation: number };
// Internal publication metadata. Only PreviewArtifact crosses the tool/renderer boundary.
export type LinkedPreviewListeners = { staticHost: '127.0.0.1' | '::1'; staticPort: number; apiHost: '127.0.0.1' | '::1'; apiPort: number };
export type LinkedExportIdentity = { key: string; listeners: LinkedPreviewListeners; token: string; titleLimit: number };
export type ActiveLinkedExport = LinkedExportIdentity & { revision: string };
export type ActiveReactFrame = { version: 1; appId: string; key: string; revision: string; digest: string; bytes: number; expandedBytes?: number };
export type PreviewShownResult = { error?: string };
type ShownDecision = { update?: ({ linked: ActiveLinkedExport | null } | { react: ReactPreviewArtifact | null });
  commit: () => void };
export type PreviewViewLease = {
  offer: (url: string | undefined, signal: AbortSignal) => Promise<number>;
  shown: (version: number, signal: AbortSignal, decide: () => ShownDecision | undefined) => Promise<PreviewShownResult>;
  close: () => Promise<void>;
};
export type BuiltPreview = { preview: string | null; reservation?: {
  webUrl: string; api: string;
  linked: LinkedExportIdentity;
  activate: (revision: PreviewRevision) => Promise<boolean>; release: () => Promise<void>;
} };

// Vite's default resolve order (it does not export the list), so the export check picks the file the exported app will.
export const viteImportExtensions: readonly string[] = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
