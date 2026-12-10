import { PhonePreview } from './phone-preview';
import type { ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { Button, IconButton, Notice } from '@jini-ai/ui-kit/react';
import type { PreviewApp, PreviewHost } from './host.ts';
import type { useLivePreview } from './preview.hooks';
import { useLivePreviewWindow, usePreviewEntry, usePreviewFrame, useWorkspacePreviewState, type WorkspacePreviewInput } from './hooks.ts';
import { ExpoDownloadApproval } from './expo-approval';

const popoutLabel = 'Open preview in its own window';

type WorkspacePreviewModel = ReturnType<typeof useWorkspacePreviewState>;

function PreviewToolbar({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { previewWindow, app, platform } = input;
  const { preview, poppedOut, popoutButton } = model;
  return <header className="preview-toolbar">
    <PreviewStatus updating={preview.updating} />
    {!poppedOut && <IconButton ref={popoutButton} label={popoutLabel} variant="ghost"
      className="jini-tooltip" attrs={{ 'data-tooltip': popoutLabel, 'data-tooltip-placement': 'left' }}
      onPress={() => void previewWindow.open({ ...app, platform })}>
      <RemixIcon name="external-link-line" size={18} />
    </IconButton>}
  </header>;
}

function RepairOfferActions({ model }: { model: WorkspacePreviewModel }) {
  const { offer, setSkipped, sendingRepair, submitRepair, repair } = model;
  if (!offer) return repair.state?.outcome === 'stopped'
    ? <p>This failure has had one repair attempt. Change source to try again.</p> : null;
  return <div className="jenzi-agy-approval-actions">
    <Button variant="secondary" agentHandle={false} disabled={sendingRepair} onPress={() => setSkipped(offer)}>Skip</Button>
    <Button agentHandle={false} disabled={sendingRepair} onPress={() => void submitRepair()}>Fix it</Button>
  </div>;
}

function repairHeading({ offer, outcome }: { offer: string | undefined; outcome: string | undefined }) {
  return offer ? 'Try a fix with Jenzi?' : outcome === 'running' ? 'Repair in progress' : 'Preview repair stopped';
}

function RepairFailure({ error, offer }: { error: WorkspacePreviewModel['repairError']; offer: string | undefined }) {
  return error?.offer === offer ? <p>{error?.message}</p> : null;
}

function RepairDiagnostic({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { offer, skipped, repairError, repair: { state }, preview } = model;
  if (!state?.diagnostic || (offer === skipped && !state.outcome)) {
    return <PreviewError error={input.previewWindow.error || preview.error || state?.diagnostic} />;
  }
  return <Notice tone="danger" className="preview-error page-error">
    <strong>{repairHeading({ offer, outcome: state.outcome })}</strong>
    <p>{state.diagnostic}</p>
    <RepairOfferActions model={model} />
    <RepairFailure error={repairError} offer={offer} />
  </Notice>;
}

function RepairOutcome({ state }: { state: WorkspacePreviewModel['repair']['state'] }) {
  if (state?.diagnostic) return null;
  if (state?.outcome === 'running') return <Notice>Repair in progress…</Notice>;
  if (state?.outcome === 'unverified') return <Notice>Repair finished. The current preview has not been verified.</Notice>;
  return null;
}

function WorkspacePhonePreview({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { app, host, active, phonePrompted } = input;
  if (!active || (model.poppedOut && !phonePrompted)) return null;
  if (app.platform !== 'expo' && app.platform !== 'linked') return null;
  return <PhonePreview startPhone={host.startPhone} key={app.id} id={app.id} standalone={app.platform === 'expo'}
    needsExpoSdk={model.preview.needsExpoSdk} prompted={phonePrompted} autoStart={app.platform === 'expo' && !model.preview.updating} />;
}

function WorkspacePreviewSurface({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { app, platform, host, previewWindow } = input;
  const { poppedOut, preview, reactWorkspace, repair } = model;
  if (poppedOut) return <PaneEmpty icon="external-link-line">
    <p>Preview is open in its own window.</p>
    <Button variant="secondary" onPress={() => void previewWindow.bringBack()}>Bring preview back</Button>
  </PaneEmpty>;
  if (app.platform === 'expo') return null;
  return <PreviewFrame host={host} {...preview} platform={platform}
    onReport={reactWorkspace ? repair.refresh : undefined} onLoad={reactWorkspace ? repair.loaded : undefined}
    empty="Build an app to see a preview." />;
}

export function useWorkspacePreview(input: WorkspacePreviewInput) {
  const { app, active, host } = input;
  const model = useWorkspacePreviewState(input);
  const pane = <div className="workbench-body preview-pane" role="tabpanel" aria-label="Preview" hidden={!active}>
    <PreviewToolbar input={input} model={model} />
    <RepairDiagnostic input={input} model={model} />
    <RepairOutcome state={model.repair.state} />
    {active && !model.poppedOut && model.preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
    <WorkspacePhonePreview input={input} model={model} />
    <WorkspacePreviewSurface input={input} model={model} />
  </div>;
  return { pane, updating: model.preview.updating };
}

type Model = ReturnType<typeof useLivePreview>;

export function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><div>{children}</div></div>;
}

export function PreviewFrame({ artifact, updating, reportScope, loaded, empty, host, platform, onReport, onLoad }: Pick<Model, 'artifact' | 'updating' | 'reportScope' | 'loaded'> & {
  empty: string; host: PreviewHost; platform: PreviewApp['platform']; onReport?: () => void; onLoad?: (key: string) => void;
}) {
  const { errorFrame, storageFailure, srcDoc } = usePreviewFrame({ artifact, reportScope, host, onReport });
  const storageStatus = artifact && storageFailure === artifact.key
    ? <PreviewError error="Preview couldn’t save app data in this browser profile." /> : null;
  if (artifact && 'expoUrl' in artifact && artifact.webUrl) return <LinkedPreviewSurface artifact={artifact} webUrl={artifact.webUrl}
    errorFrame={errorFrame} storageStatus={storageStatus} />;
  return <div className="preview-render">
    {storageStatus}
    {artifact && srcDoc ? <iframe ref={errorFrame} key={artifact.key} title={platform === 'vue' ? 'Vue app preview' : 'React app preview'} srcDoc={srcDoc} onLoad={() => {
      loaded(artifact.key);
      onLoad?.(artifact.key);
    }}
      sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" />
      : <PaneEmpty icon="window-line">{updating ? 'Preparing preview…' : empty}</PaneEmpty>}
  </div>;
}

function LinkedPreviewSurface({ artifact, webUrl, errorFrame, storageStatus }: {
  artifact: Extract<NonNullable<Model['artifact']>, { expoUrl: string }>; webUrl: string;
  errorFrame: { current: HTMLIFrameElement | null }; storageStatus: ReactNode;
}) {
  return <div className="preview-render linked-preview" data-revision={artifact.revision}>
      {storageStatus}
      <div className="linked-preview-info">
        <span>Shared revision <code title={artifact.revision}>{artifact.revision?.slice(0, 10)}</code></span>
        <details><summary>Open on simulator/device</summary>
          <p>From the project’s Files directory, install the locked npm batch, then run this with an installed iOS simulator runtime. The preview must stay open to supply the local task API.</p>
          <code>{artifact.nativeCommand}</code>
        </details>
      </div>
      <section aria-label="React web preview" className="linked-pane">
        <div className="linked-pane-label">React web preview</div>
        <iframe ref={errorFrame} key={artifact.key + '-web'} title="React web preview" src={webUrl} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer"/>
      </section>
    </div>;
}

export function PreviewStatus({ updating }: Pick<Model, 'updating'>) {
  return <span role="status" className="preview-status">{updating ? 'Updating…' : ''}</span>;
}

export function PreviewError({ error }: { error?: string }) {
  return error ? <p role="alert" className="preview-error page-error">{error}</p> : null;
}

function LivePreviewWindow({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const { preview, closeError, returnToJenzi } = useLivePreviewWindow({ app, host });
  return <main className="live-preview-window">
    <header className="preview-toolbar">
      <h1>{app.name}</h1>
      <PreviewStatus updating={preview.updating} />
      <Button variant="secondary" onPress={() => void returnToJenzi()}>
        <RemixIcon name="arrow-left-line" size={16} /> Return to Jenzi
      </Button>
    </header>
    <PreviewError error={closeError || preview.error} />
    {preview.needsExpoSdk && <ExpoDownloadApproval host={host} key={app.id} id={app.id} />}
    {(app.platform === 'expo' || app.platform === 'linked') &&
      <PhonePreview startPhone={host.startPhone} key={app.id} id={app.id} standalone={app.platform === 'expo'} needsExpoSdk={preview.needsExpoSdk}
        autoStart={app.platform === 'expo' && !preview.updating} />}
    {app.platform !== 'expo' && <PreviewFrame host={host} {...preview} platform={app.platform} empty="Build an app in Jenzi to see a preview." />}
  </main>;
}

export function LivePreviewEntry({ id, host }: { id: string; host: PreviewHost }) {
  const { app, error } = usePreviewEntry({ id, host });
  return app ? <LivePreviewWindow app={app} host={host} /> : <main className="live-preview-window">
    {error ? <PreviewError error={error} /> : <p role="status" className="preview-error">Loading app…</p>}
  </main>;
}
