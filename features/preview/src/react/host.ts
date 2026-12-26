import type { BuildTarget } from '../expo-readiness.ts';
import type { AndroidPhoneInput, AndroidPhoneResult, ExpoDownloadAction, ExpoDownloadStatus, PhoneControl, PhoneControlResult, PreviewPlatform, PreviewRepairState, PreviewReportResult, PreviewRuntimeReport, PreviewShownResult, PreviewView } from '../contract.ts';

export type PreviewApp = { id: string; name: string; platform: PreviewPlatform; faces?: { web: boolean; mobile: boolean }; facesError?: string };
/** Web, Mobile or Both. The shell owns the rule (apps contract); Preview only follows it. */
export type PreviewKind = 'web' | 'mobile' | 'both';
export type DesktopPreview = {
  open: (appId: string) => Promise<void>;
  close: () => Promise<void>;
  current: () => Promise<string | undefined>;
  returnToJenzi: () => Promise<void>;
  /** PNG pixels of a rectangle of this window, in CSS pixels. Desktop app only. */
  capture?: (rect: { x: number; y: number; width: number; height: number }) => Promise<Uint8Array>;
  capturePhone?: (appId: string, html: string, screen?: string) => Promise<Uint8Array>;
  onClosed: (callback: (appId: string) => void) => () => void;
};

/** An Expo cloud build that was started for an app. */
export type CloudBuild = { buildId: string; url: string; startedAt: string; status?: string; installUrl?: string } & Partial<BuildTarget>;

export type PreviewSourceChange = { key: string; generation?: number };

export type PreviewHost = {
  subscribeChanges: (id: string, viewId: string, onChange: (source?: PreviewSourceChange) => void) => () => void;
  render: (id: string, viewId: string, signal: AbortSignal) => Promise<PreviewView>;
  /** Owner-safe copy for a failed render request. */
  renderFailure: (cause: unknown) => string;
  shown: (input: { id: string; viewId: string; leaseVersion: number; phone?: boolean; visible: boolean }) => Promise<PreviewShownResult>;
  report: (input: { id: string; viewId: string; leaseVersion: number; revision: string; artifactKey: string; report: PreviewRuntimeReport }) => Promise<PreviewReportResult>;
  reportFailure: () => void;
  repairState: (input: { id: string; viewId: string; leaseVersion: number; observed?: true }, signal: AbortSignal) => Promise<PreviewRepairState>;
  runtimeEvent: string;
  maxErrorLength: number;
  bindStorage: (id: string, frames: () => (HTMLIFrameElement | null)[], onFailure: () => void) => () => void;
  isAppId: (id: string) => boolean;
  appKind: (app: PreviewApp) => PreviewKind;
  expoFiles: (id: string, signal: AbortSignal) => Promise<Readonly<Record<string, string>>>;
  listApps: (signal: AbortSignal) => Promise<PreviewApp[]>;
  workspacePath: (id: string) => string;
  desktop: () => DesktopPreview | undefined;
  startPhone: (id: string, signal: AbortSignal, lastGood?: string, session?: number, clearSession?: string) => Promise<NonNullable<Response['body']>>;
  phoneControl: (input: PhoneControl, signal: AbortSignal) => Promise<PhoneControlResult>;
  androidPhone: (input: AndroidPhoneInput, signal: AbortSignal) => Promise<AndroidPhoneResult>;
  stopPhone: (id: string, sessionId: string, signal: AbortSignal) => Promise<unknown>;
  expoDownload: (id: string, action: ExpoDownloadAction, signal: AbortSignal) => Promise<ExpoDownloadStatus>;
  startCloudBuild: (id: string, signal: AbortSignal, target: BuildTarget, acknowledged?: string) => Promise<CloudBuild>;
  cloudBuildUsage: (id: string, signal: AbortSignal) => Promise<{ used: number; pending?: string; hasTests: boolean }>;
  cloudBuildStatus: (id: string, signal: AbortSignal) => Promise<{ started: false } | (CloudBuild & { started: true })>;
};
