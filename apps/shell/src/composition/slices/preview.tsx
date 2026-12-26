import { ExpoPhonePanel, LivePreviewEntry, WhatIsExpo, usePreviewWindow, type DesktopPreview, type PreviewHost, type PreviewWindowControls } from '@jenzi/preview/react';
import { rendererReporter } from '../../app/browser-telemetry';
import { mobileStoreFixture } from '../app-nav/hooks';
import { shippingPath } from '../../shared/shell-pages';
import { invoke, shellWindowId, toolActionNotice } from '../../shared/api';
import { subscribeWorkspace } from '../../shared/workspace-events';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { appIdPattern, appKind, phonePreviewOperation, platformFaces, type AppSummary } from '../../shared/contracts';
import { livePreviewPath, livePreviewRoute, workspacePath } from '../../shared/paths';
import { maxPreviewErrorLength, previewRuntimeEvent } from '../../shared/preview-errors.mjs';
import { bindPreviewStorage } from '../../shared/preview-storage';
export { PhoneReportProvider } from '@jenzi/preview/react';

declare global {
  interface Window { jenziPreview?: DesktopPreview }
}

export const previewHost: PreviewHost = {
  subscribeChanges(id, viewId, onChange) {
    const nativeWindow = window.jenziPreview && window.location.pathname === livePreviewRoute
      ? new URLSearchParams(window.location.search).get('previewWindow') : undefined;
    let seen: string | undefined;
    return subscribeWorkspace({ topic: 'preview', id, viewId,
      windowId: nativeWindow && appIdPattern.test(nativeWindow) ? nativeWindow : shellWindowId() }, change => {
      // Joining a different tab replaces the stream, not this preview.
      if (!change || typeof change !== 'object' || !('key' in change)
          || typeof change.key !== 'string' || change.key === seen) return;
      seen = change.key;
      const source = 'source' in change ? change.source : undefined;
      onChange(source && typeof source === 'object' && 'key' in source && typeof source.key === 'string'
        ? { key: source.key, generation: 'generation' in source && typeof source.generation === 'number' ? source.generation : undefined }
        : undefined);
    });
  },
  render: (id, viewId, signal) => invoke('workspace.preview', { id, viewId }, signal),
  renderFailure: cause => toolActionNotice(cause, 'The preview could not load.', 'PREVIEW_LOAD_FAILED'),
  shown: input => invoke('workspace.preview_shown', input),
  report: input => invoke('workspace.preview_errors', input),
  reportFailure: () => {
    rendererReporter.record({ error: new Error('Could not deliver preview report.'), step: 'Report preview errors', operation: 'jenzi.preview' });
  },
  repairState: (input, signal) => invoke('workspace.preview_repair_state', { ...input, windowId: shellWindowId() }, signal),
  runtimeEvent: previewRuntimeEvent, maxErrorLength: maxPreviewErrorLength, bindStorage: bindPreviewStorage,
  isAppId: id => appIdPattern.test(id),
  appKind: app => appKind(app.faces ?? platformFaces(app.platform)),
  expoFiles: async (id, signal) => (await invoke('workspace.read_source', { id }, signal)).files,
  listApps: signal => invoke('apps.list', {}, signal),
  workspacePath,
  desktop: () => window.jenziPreview,
  phoneControl: (input, signal) => invoke('workspace.phone_control', input, signal),
  androidPhone: (input, signal) => invoke('workspace.android_phone', input, signal),
  stopPhone: (id, sessionId, signal) => invoke('workspace.phone_control', { id, sessionId, action: 'stop' }, signal),
  async startPhone(id, signal, lastGood, session, clearSession) {
    const reply = await fetch('/api/tools/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: phonePreviewOperation, input: { id, lastGood, session, clearSession } }), signal,
    });
    if (!reply.ok) {
      const body = await reply.json();
      throw Object.assign(new Error(body.error), { lastGoodPhone: body.lastGoodPhone, busyPhone: body.busyPhone });
    }
    return reply.body!;
  },
  expoDownload: (id, action, signal) => invoke('workspace.expo_download', { id, action }, signal),
  startCloudBuild: (id, signal, target, acknowledged) => invoke('expo.dev_build', { id, acknowledged, ...target }, signal),
  cloudBuildUsage: (id, signal) => invoke('expo.dev_build_usage', { id }, signal),
  cloudBuildStatus: (id, signal) => invoke('expo.dev_build_status', { id }, signal),
};

/** The left-menu Expo page (owner 12-10): the selected app's phone QR, Expo Go steps and link status. */
export function ExpoPage({ app, appLabel = app.name, draft }: { app: AppSummary; appLabel?: string; draft: (text: string) => void }) {
  return <section className="jini-page expo-page">
    <PageHeader title="Expo" kicker={appLabel} actions={<div className="jini-page-actions">
      <WhatIsExpo />
      <a className="text-link" href={workspacePath(app.id)}>Open workspace</a>
    </div>} />
    <ExpoPhonePanel app={app} host={previewHost} draft={draft} storePath={mobileStoreFixture(app) ? shippingPath(app.id) : undefined} />
  </section>;
}

export const LivePreview = ({ id }: { id: string }) => <LivePreviewEntry id={id} host={previewHost} />;
export const useShellPreviewWindow = (): PreviewWindowControls => usePreviewWindow(previewHost.desktop(), livePreviewPath);
