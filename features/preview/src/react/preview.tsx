import { PhonePreview } from './phone-preview';
import type { ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, Dialog, IconButton, Notice } from '@jini-ai/ui-kit/react';
import type { PreviewApp, PreviewHost } from './host.ts';
import type { useLivePreview } from './preview.hooks';
import { useLivePreviewWindow, usePreviewEntry, usePreviewFace, usePreviewFrame, useRunOnDevice, useWorkspacePreviewState, type PreviewFace, type WorkspacePreviewInput } from './hooks.ts';
import { ExpoDownload } from './expo-download';

const popoutLabel = 'Open preview in its own window';
const refreshLabel = 'Refresh preview';

type WorkspacePreviewModel = ReturnType<typeof useWorkspacePreviewState>;
type PreviewFaceModel = ReturnType<typeof usePreviewFace>;
const faceTabs = [
  { id: 'web', label: 'Web', handle: 'preview-face-web' },
  { id: 'phone', label: 'Phone', handle: 'preview-face-phone' },
];

/** A Both app's Web | Phone switch. Web and Mobile apps have one face, so they show none. */
function PreviewFaceSwitch({ face }: { face: PreviewFaceModel }) {
  if (face.kind !== 'both') return null;
  return <TabBar tabs={faceTabs} activeId={face.face} ariaLabel="Preview face" onChange={id => face.select(id === 'phone' ? 'phone' : 'web')} />;
}

/** The simulator command for a linked app's phone build, behind one button. */
function RunOnDevice({ artifact }: { artifact: Model['artifact'] }) {
  const device = useRunOnDevice();
  const command = artifact && 'nativeCommand' in artifact ? artifact.nativeCommand : undefined;
  if (!command) return null;
  return <>
    <Button variant="secondary" onPress={device.show}>Run on device</Button>
    {device.open && <Dialog open className="workspace-dialog" title="Run on device" onClose={device.close}>
      <p>In the project’s Files folder, run <code>npm ci</code>, then run this command. You need an iOS simulator installed. Keep this preview open, because the app gets its data from it.</p>
      <pre className="run-command">{command}</pre>
      <Button variant="primary" onPress={() => device.copy(command)}>{device.copied ? 'Copied' : 'Copy command'}</Button>
    </Dialog>}
  </>;
}

function PreviewToolbar({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { previewWindow, app, platform, refresh } = input;
  const { preview, poppedOut, popoutButton, addFace } = model;
  const revision = model.face.face === 'web' ? preview.artifact?.revision : undefined;
  return <header className="preview-toolbar">
    {!poppedOut && <PreviewFaceSwitch face={model.face} />}
    <PreviewStatus updating={preview.updating} />
    <div className="preview-toolbar-actions">
      {revision && <span className="preview-version" title={revision}><span className="preview-version-word">Version </span><code>{revision.slice(0, 7)}</code></span>}
      {!poppedOut && addFace.available && <Button variant="secondary" disabled={addFace.disabled}
        onPress={() => void addFace.add()}>{addFace.label}</Button>}
      {refresh && <IconButton label={refreshLabel} variant="ghost" className="jini-tooltip"
        attrs={{ 'data-tooltip': refreshLabel, 'data-tooltip-placement': 'left' }}
        disabled={refresh.disabled || (preview.updating && !preview.retry)} onPress={refresh.run}>
        <RemixIcon name="refresh-line" size={18} />
      </IconButton>}
      {!poppedOut && <IconButton ref={popoutButton} label={popoutLabel} variant="ghost"
        className="jini-tooltip" attrs={{ 'data-tooltip': popoutLabel, 'data-tooltip-placement': 'left' }}
        onPress={() => void previewWindow.open({ ...app, platform })}>
        <RemixIcon name="external-link-line" size={18} />
      </IconButton>}
      {!poppedOut && <RunOnDevice artifact={preview.artifact} />}
    </div>
  </header>;
}

function RepairOfferActions({ model }: { model: WorkspacePreviewModel }) {
  const { offer, setSkipped, sendingRepair, submitRepair } = model;
  if (!offer) return null;
  return <div className="jenzi-agy-approval-actions">
    <Button variant="secondary" agentHandle={false} disabled={sendingRepair} onPress={() => setSkipped(offer)}>Skip</Button>
    <Button agentHandle={false} disabled={sendingRepair} onPress={() => void submitRepair()}>Fix it</Button>
  </div>;
}

function repairSummary({ offer, outcome }: { offer: string | undefined; outcome: string | undefined }) {
  if (offer) return 'Jenzi can try to fix it.';
  if (outcome === 'running') return 'You can follow along in the chat.';
  // One automatic fix per app version, so this can be a newer error than the one that was tried.
  return outcome === 'stopped' ? 'Jenzi already tried one fix on this version. Describe what is wrong in the chat to keep going.' : null;
}

function RepairFailure({ error, offer }: { error: WorkspacePreviewModel['repairError']; offer: string | undefined }) {
  return error?.offer === offer ? <p className="preview-issue-failure">{error?.message}</p> : null;
}

// Skipped is still failing: keep one quiet line, with the browser wording folded under it.
function SkippedError({ diagnostic }: { diagnostic: string }) {
  return <div role="alert" className="preview-error">
    <details><summary>Your app hit an error</summary><pre>{diagnostic}</pre></details>
  </div>;
}

function RepairDiagnostic({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { offer, skipped, repairError, repair: { state }, preview } = model;
  if (preview.retry) return <PreviewRequestFailure other={input.previewWindow.error} preview={preview} />;
  const other = input.previewWindow.error || preview.error;
  if (!state?.diagnostic) return <PreviewError error={other} />;
  if (offer === skipped && !state.outcome) {
    return other ? <PreviewError error={other} /> : <SkippedError diagnostic={state.diagnostic} />;
  }
  const summary = repairSummary({ offer, outcome: state.outcome });
  return <Notice tone="danger" className="preview-issue">
    <RemixIcon name="error-warning-line" size={18} />
    <div className="preview-issue-text">
      <strong>{state.outcome === 'running' ? 'Fixing the error…' : 'Your app hit an error'}</strong>
      {summary && <p>{summary}</p>}
      <RepairFailure error={repairError} offer={offer} />
      {/* Browser wording is for whoever wants it; the card says what happened in plain words. */}
      <details><summary>Error details</summary><pre>{state.diagnostic}</pre></details>
    </div>
    <RepairOfferActions model={model} />
  </Notice>;
}

function RepairOutcome({ state }: { state: WorkspacePreviewModel['repair']['state'] }) {
  if (state?.diagnostic) return null;
  if (state?.outcome === 'running') return <Notice>Repair in progress…</Notice>;
  if (state?.outcome === 'unverified') return <Notice>Repair finished. The current preview has not been verified.</Notice>;
  return null;
}

function SkippedPreviewFiles({ files }: { files: Model['skipped'] }) {
  if (!files?.length) return null;
  return <Notice tone="warning" className="preview-error">
    Preview skipped files with unsupported names. {files.map(file => file.path).join(', ')}
  </Notice>;
}

function WorkspacePhonePreview({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { app, host, active, phonePrompted } = input;
  if (!active || (model.poppedOut && !phonePrompted)) return null;
  if (model.face.face !== 'phone') return null;
  return <PhonePreview setupPending={model.preview.setupPending} sourceRevision={model.preview.sourceRevision} host={host} key={app.id} id={app.id}
    assistantPhoneSession={model.preview.assistantPhoneSession}
    needsExpoSdk={model.preview.needsExpoSdk} prompted={phonePrompted} autoStart={!model.preview.updating && !phonePrompted} />;
}

function WorkspacePreviewSurface({ input, model }: { input: WorkspacePreviewInput; model: WorkspacePreviewModel }) {
  const { platform, host, previewWindow } = input;
  const { poppedOut, preview, webVisible, repair } = model;
  if (poppedOut) return <PaneEmpty icon="external-link-line">
    <p>Preview is open in its own window.</p>
    <Button variant="secondary" onPress={() => void previewWindow.bringBack()}>Bring preview back</Button>
  </PaneEmpty>;
  if (model.face.face !== 'web' || preview.needsExpoSdkToShow) return null;
  return <PreviewFrame host={host} {...preview} platform={platform}
    onReport={webVisible ? repair.refresh : undefined} onLoad={webVisible ? repair.loaded : undefined}
    empty="Build an app to see a preview." />;
}

/** What is on screen starts the download when the server says it needs it: the Phone face, or a view that cannot be built without it. */
function PreviewExpoDownload({ id, face, preview, host }: { id: string; face: PreviewFace; preview: Pick<Model, 'needsExpoSdk' | 'needsExpoSdkToShow'>; host: PreviewHost }) {
  if (!preview.needsExpoSdk || !(face === 'phone' || preview.needsExpoSdkToShow)) return null;
  return <ExpoDownload auto host={host} key={id} id={id} />;
}

export function useWorkspacePreview(input: WorkspacePreviewInput) {
  const { app, active, host } = input;
  const model = useWorkspacePreviewState(input);
  const pane = <div className="workbench-body preview-pane" role="tabpanel" tabIndex={0} aria-label="Preview" hidden={!active}>
    <PreviewToolbar input={input} model={model} />
    <SkippedPreviewFiles files={model.preview.skipped} />
    {model.addFace.error && <p role="alert" className="page-error">{model.addFace.error}</p>}
    {(model.face.face === 'web' || model.repair.state?.diagnostic || model.preview.retry) && <RepairDiagnostic input={input} model={model} />}
    {model.face.face === 'web' && <RepairOutcome state={model.repair.state} />}
    {active && !model.poppedOut && <PreviewExpoDownload id={app.id} face={model.face.face} preview={model.preview} host={host} />}
    <WorkspacePhonePreview input={input} model={model} />
    <WorkspacePreviewSurface input={input} model={model} />
  </div>;
  // A request that offers a retry must not also hold Run build and Refresh preview disabled.
  return { pane, updating: model.preview.updating && !model.preview.retry };
}

type Model = ReturnType<typeof useLivePreview>;

export function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><div>{children}</div></div>;
}

/** Built apps can save files, as they can once published. linked.ts sends the same list in its CSP, and the browser applies the stricter one. */
const previewSandbox = 'allow-scripts allow-forms allow-downloads';

export function PreviewFrame({ artifact, updating, error, reportScope, loaded, empty, host, platform, onReport, onLoad }: Pick<Model, 'artifact' | 'updating' | 'error' | 'reportScope' | 'loaded'> & {
  empty: string; host: PreviewHost; platform: PreviewApp['platform']; onReport?: () => void; onLoad?: (key: string) => void;
}) {
  const { errorFrame, storageFailure, srcDoc } = usePreviewFrame({ artifact, reportScope, host, onReport });
  const storageStatus = artifact && storageFailure === artifact.key
    ? <PreviewError error="Preview couldn’t save app data in this browser profile." /> : null;
  if (artifact && 'webUrl' in artifact) return <LinkedPreviewSurface key={reportScope.serverOrigin ?? 'offline'} appId={reportScope.id} artifact={artifact} webUrl={artifact.webUrl}
    errorFrame={errorFrame} storageStatus={storageStatus} onLoad={() => onLoad?.(artifact.key)} />;
  return <div className="preview-render" data-revision={artifact?.revision} data-app={reportScope.id}>
    {storageStatus}
    {artifact && srcDoc ? <iframe ref={errorFrame} key={artifact.key + (reportScope.serverOrigin ?? '')} title={platform === 'vue' ? 'Vue app preview' : 'React app preview'} srcDoc={srcDoc} onLoad={event => {
      event.currentTarget.dataset.loaded = artifact.revision;
      loaded(artifact.key);
      onLoad?.(artifact.key);
    }}
      sandbox={previewSandbox} referrerPolicy="no-referrer" />
      : <PaneEmpty icon={error ? 'error-warning-line' : 'window-line'}>
        {updating ? 'Preparing preview…' : error ? 'Preview failed. The reason is shown above.' : empty}
      </PaneEmpty>}
  </div>;
}

function LinkedPreviewSurface({ appId, artifact, webUrl, errorFrame, storageStatus, onLoad }: {
  appId: string; onLoad: () => void;
  artifact: Extract<NonNullable<Model['artifact']>, { webUrl: string }>; webUrl: string;
  errorFrame: { current: HTMLIFrameElement | null }; storageStatus: ReactNode;
}) {
  return <div className="preview-render linked-preview" data-revision={artifact.revision} data-app={appId}>
    {storageStatus}
    <iframe ref={errorFrame} key={artifact.key + '-web'} title="React web preview" onLoad={event => {
      event.currentTarget.dataset.loaded = artifact.revision;
      onLoad();
    }} src={webUrl} sandbox={previewSandbox} referrerPolicy="no-referrer"/>
  </div>;
}

export function PreviewStatus({ updating }: Pick<Model, 'updating'>) {
  return <span role="status" className="preview-status">{updating ? 'Updating…' : ''}</span>;
}

export function PreviewError({ error }: { error?: string }) {
  return error ? <p role="alert" className="preview-error page-error">{error}</p> : null;
}

function PreviewRequestFailure({ other, preview }: { other?: string; preview: Pick<Model, 'error' | 'retry'> }) {
  return <>
    <PreviewError error={other} />
    <PreviewError error={preview.error} />
    <div className="preview-retry"><Button variant="secondary" onPress={preview.retry}>Try again</Button></div>
  </>;
}

function LivePreviewWindow({ app, host }: { app: PreviewApp; host: PreviewHost }) {
  const { face, preview, closeError, returnToJenzi } = useLivePreviewWindow({ app, host });
  return <main className="live-preview-window">
    <header className="preview-toolbar">
      <h1>{app.name}</h1>
      <PreviewStatus updating={preview.updating} />
      {face.face === 'web' && <RunOnDevice artifact={preview.artifact} />}
      <Button variant="secondary" onPress={() => void returnToJenzi()}>
        <RemixIcon name="arrow-left-line" size={16} /> Return to Jenzi
      </Button>
    </header>
    <SkippedPreviewFiles files={preview.skipped} />
    {preview.retry ? <PreviewRequestFailure other={closeError} preview={preview} />
      : <PreviewError error={closeError || preview.error} />}
    <PreviewExpoDownload id={app.id} face={face.face} preview={preview} host={host} />
    <PreviewFaceSwitch face={face} />
    {face.face === 'phone' && <PhonePreview setupPending={preview.setupPending} sourceRevision={preview.sourceRevision} host={host} key={app.id} id={app.id} needsExpoSdk={preview.needsExpoSdk}
      assistantPhoneSession={preview.assistantPhoneSession}
      autoStart={!preview.updating} />}
    {face.face === 'web' && !preview.needsExpoSdkToShow && <PreviewFrame host={host} {...preview} platform={app.platform} empty="Build an app in Jenzi to see a preview." />}
  </main>;
}

export function LivePreviewEntry({ id, host }: { id: string; host: PreviewHost }) {
  const { app, error } = usePreviewEntry({ id, host });
  return app ? <LivePreviewWindow app={app} host={host} /> : <main className="live-preview-window">
    {error ? <PreviewError error={error} /> : <p role="status" className="preview-error">Loading app…</p>}
  </main>;
}
