import { PhonePreview } from './phone-preview';
import { useEffect, useRef } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, IconButton, TextField } from '@jini-ai/ui-kit/react';
import { isEditableSourcePath, unverifiedUndoTitle, unverifiedUndoDescription, type AppSummary } from '../../shared/contracts';
import { tabs, useAppNameEditor, type useWorkspace } from './hooks';
import { useLivePreview } from './preview.hooks';
import { ExpoDownloadApproval, PaneEmpty, PreviewError, PreviewFrame, PreviewStatus } from './preview';
import type { usePreviewWindow } from './preview-window.hooks';
import { WorkspaceTerminal } from './terminal';

export { useWorkspace } from './hooks';
export { LivePreviewEntry } from './preview';
export { usePreviewWindow } from './preview-window.hooks';
type Model = ReturnType<typeof useWorkspace>;
type View = typeof tabs[number];

const tabIcons: Record<View, string> = { Code: 'code-s-slash-line', Diff: 'git-merge-line', Preview: 'window-line' };
const workbenchTabs = tabs.map((tab) => ({ id: tab, label: tab, icon: <RemixIcon name={tabIcons[tab]} size={16} /> }));

function FileButton({ path, model }: { path: string; model: Model }) {
  const fileName = path.replace(/^src\//, '');
  return <button type="button" aria-current={model.path === path ? 'true' : undefined}
    title={path} onClick={() => model.select(path)}>
    <RemixIcon name="file-code-line" size={15} /><span>{fileName}</span>
  </button>;
}

/** Keep the gutter in sync with the native editor's vertical scroll. */
function SourceEditor({ model, source, readOnly }: { model: Model; source: string; readOnly: boolean }) {
  const gutter = useRef<HTMLPreElement>(null);
  const lineNumbers = source.split('\n').map((_, index) => index + 1).join('\n');
  return <div className="source-editor">
    <pre ref={gutter} aria-hidden="true">{lineNumbers}</pre>
    <textarea aria-label={`Editor for ${model.path}`} spellCheck={false} wrap="off"
      readOnly={readOnly || model.saving} value={source}
      onScroll={(event) => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop; }}
      onChange={(event) => model.setDraft(event.target.value)} />
  </div>;
}

function Code({ model }: { model: Model }) {
  const files = model.snapshot?.files ?? {};
  const paths = Object.keys(files).sort();
  const sourcePaths = paths.filter(isEditableSourcePath);
  const content = files[model.path];
  const readOnly = !isEditableSourcePath(model.path);
  return (
    <div className="code-pane">
      <section className="file-tree" aria-label="Project files">
        <h2 className="workbench-label">Files</h2>
        {sourcePaths.length > 0 && <details open><summary><RemixIcon name="folder-3-line" size={15} /> Source</summary>
          {sourcePaths.map((path) => <FileButton key={path} path={path} model={model} />)}</details>}
        {paths.filter((path) => !isEditableSourcePath(path)).map((path) => <FileButton key={path} path={path} model={model} />)}
        {!paths.length && <p>No files yet</p>}
      </section>
      {content === undefined ? <PaneEmpty icon="file-code-line">Generated files appear here.</PaneEmpty> : <div className="editor">
        <header>
          <span className="editor-path" title={model.path}>{model.path}</span>
          {readOnly ? <span className="editor-status">Read only</span> : <div className="editor-actions">
            {model.draft !== null && <Button variant="ghost" disabled={model.saving} onPress={() => model.setDraft(null)}>Discard</Button>}
            <Button variant="secondary" disabled={model.saving || model.draft === null || model.draft === content}
              onPress={() => void model.save()}>{model.saving ? 'Saving…' : 'Save'}</Button>
          </div>}
        </header>
        <SourceEditor key={model.path} model={model} source={model.draft ?? content} readOnly={readOnly} />
      </div>}
    </div>
  );
}

function UndoConfirmation({ model, offer }: { model: Model; offer: NonNullable<Model['undoOffer']> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="jenzi-agy-approval" aria-label={unverifiedUndoTitle}
    onCancel={event => { event.preventDefault(); model.cancelUndo(); }}>
    <h2>{unverifiedUndoTitle}</h2>
    <p>{unverifiedUndoDescription}</p>
    <ul>{offer.paths.map(path => <li key={path}><code>{path}</code></li>)}</ul>
    <div className="jenzi-agy-approval-actions">
      <Button variant="secondary" agentHandle={false} onPress={model.cancelUndo}>Cancel</Button>
      <Button agentHandle={false} onPress={() => void model.undoTurn(offer.turnId, offer.token)}>Undo these changes</Button>
    </div>
  </dialog>;
}

function Diff({ model }: { model: Model }) {
  const changes = model.snapshot?.changes ?? [];
  if (!changes.length && !model.turns.length && !model.turnStatus) return <PaneEmpty icon="git-merge-line">No changes in this session.</PaneEmpty>;
  return <div className="diff-pane">
    {model.undoOffer && <UndoConfirmation model={model} offer={model.undoOffer} />}
    {!!model.turns.length && <section aria-label="Recent AI turns">
      <h2>Recent AI turns</h2>
      <ul>{model.turns.map(turn => <li key={turn.turnId}>
        <time dateTime={turn.at}>{new Date(turn.at).toLocaleString()}</time>
        {' · '}{turn.changes.length ? turn.changes.map(({ path }) => path).join(', ') + ' ' : ''}
        {turn.undone ? <span>Undone</span> : turn.untrackedNativeEdit
          ? <span>Can't undo: edited outside Jenzi's tracking</span> : <Button variant="secondary" disabled={model.undoing}
          onPress={() => void model.undoTurn(turn.turnId)}>Undo</Button>}
      </li>)}</ul>
    </section>}
    {model.turnStatus && <p role="status">{model.turnStatus}</p>}
    {changes.map(({ path, before, after }) => <section key={path}>
    <h2>{path} <span>{before === null ? 'Added' : after === null ? 'Removed' : 'Modified'}</span></h2>
    <div className="diff-files">
      {before !== null && <div><div className="diff-caption diff-before">Before</div><pre>{before}</pre></div>}
      {after !== null && <div><div className="diff-caption diff-after">After</div><pre>{after}</pre></div>}
    </div>
  </section>)}</div>;
}

const popoutLabel = 'Open preview in its own window';

function AppName({ app, renameApp }: { app: AppSummary; renameApp: (id: string, name: string) => Promise<void> }) {
  const { draft, error, saving, trigger, focusEditor, start, change, cancel, save } = useAppNameEditor(app, renameApp);

  return draft === null ? <h1>
    <button className="workspace-app-name" type="button" ref={trigger} title="Rename app" onClick={start}>{app.name}</button>
  </h1> : <form className="workspace-rename" onSubmit={(event) => {
    event.preventDefault();
    void save();
  }} onKeyDown={(event) => {
    if (event.key !== 'Escape' || saving) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }}>
    <TextField label="Rename app" ref={focusEditor}
      value={draft} onValueChange={({ value }) => change(value)} disabled={saving} />
    <Button variant="secondary" type="submit" disabled={saving || !draft.trim()}>Save</Button>
    {error && <span className="page-error" role="alert">{error}</span>}
  </form>;
}

export function Workspace({ app, agentUpdate, previewWindow, renameApp, useWorkspaceHook }: {
  app: AppSummary; agentUpdate?: { reply?: Parameters<Model['onReply']>[0] };
  previewWindow: ReturnType<typeof usePreviewWindow>; renameApp: (id: string, name: string) => Promise<void>; useWorkspaceHook: () => Model;
}) {
  const model = useWorkspaceHook();
  const { onReply, setTab, phonePrompted } = model;
  const poppedOut = previewWindow.appId === app.id;
  const preview = useLivePreview(app.id, model.previewConnection, model.tab === 'Preview' && !poppedOut && app.platform !== 'expo');
  const wasPoppedOut = useRef(poppedOut);
  const popoutButton = useRef<HTMLButtonElement>(null);
  const appliedUpdate = useRef(agentUpdate);
  useEffect(() => {
    if (!agentUpdate || appliedUpdate.current === agentUpdate) return;
    appliedUpdate.current = agentUpdate;
    if (agentUpdate.reply) onReply(agentUpdate.reply);
  }, [agentUpdate, onReply]);
  useEffect(() => {
    const returning = wasPoppedOut.current && !poppedOut;
    wasPoppedOut.current = poppedOut;
    if (!returning) return;
    setTab('Preview');
    const frame = requestAnimationFrame(() => popoutButton.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [poppedOut, setTab]);
  return (
    <section className="workspace-page">
      <header className="workspace-heading">
        <a className="text-link" href="/apps">Apps</a>
        <RemixIcon name="arrow-right-s-line" size={15} /><AppName app={app} renameApp={renameApp} />
      </header>
      <section className="workbench" aria-label="Workbench">
        <TabBar tabs={workbenchTabs} activeId={model.tab} ariaLabel="Workbench views"
          onChange={(id) => { const tab = tabs.find((tab) => tab === id); if (tab) model.setTab(tab); }} />
        {model.error && <p role="alert" className="page-error workbench-error">{model.error}</p>}
        <div className="workbench-body" role="tabpanel" aria-label="Code" hidden={model.tab !== 'Code'}><Code model={model} /></div>
        <div className="workbench-body" role="tabpanel" aria-label="Diff" hidden={model.tab !== 'Diff'}><Diff model={model} /></div>
        <div className="workbench-body preview-pane" role="tabpanel" aria-label="Preview" hidden={model.tab !== 'Preview'}>
          <header className="preview-toolbar">
            <PreviewStatus updating={preview.updating} />
            {!poppedOut && <IconButton ref={popoutButton} label={popoutLabel} variant="ghost"
              className="jini-tooltip" attrs={{ 'data-tooltip': popoutLabel, 'data-tooltip-placement': 'left' }}
              onPress={() => void previewWindow.open({ ...app, platform: model.snapshot?.platform ?? app.platform })}>
              <RemixIcon name="external-link-line" size={18} />
            </IconButton>}
          </header>
          <PreviewError error={previewWindow.error || preview.error} />
          {model.tab === 'Preview' && !poppedOut && preview.needsExpoSdk && <ExpoDownloadApproval key={app.id} id={app.id} />}
          {model.tab === 'Preview' && (!poppedOut || phonePrompted) && (app.platform === 'expo' || app.platform === 'linked') &&
            <PhonePreview key={app.id} id={app.id} standalone={app.platform === 'expo'}
              needsExpoSdk={preview.needsExpoSdk} prompted={phonePrompted} />}
          {poppedOut ? <PaneEmpty icon="external-link-line">
            <p>Preview is open in its own window.</p>
            <Button variant="secondary" onPress={() => void previewWindow.bringBack()}>Bring preview back</Button>
          </PaneEmpty> : app.platform !== 'expo' && <PreviewFrame {...preview} empty="Build an app to see a preview." />}
        </div>
        <div className="workspace-actions">
          {model.snapshot?.platform === 'react' && !Object.keys(model.snapshot.files).length
            ? <Button variant="ghost" disabled={model.busy} onPress={() => void model.loadStarter()}>Use offline todo starter</Button>
            : <>
              <Button variant="ghost" disabled={model.busy || preview.updating || !model.snapshot}
                onPress={() => void model.runPreviewAction('workspace.build')}>Run build</Button>
              <Button variant="ghost" disabled={model.busy || preview.updating || !model.snapshot}
                onPress={() => void model.runPreviewAction('workspace.refresh_preview')}>Refresh preview</Button>
            </>}
          {(model.tab !== 'Preview' && preview.updating) || model.buildStatus
            ? <span role="status" className="build-status">{model.tab !== 'Preview' && preview.updating ? 'Updating…' : model.buildStatus}</span> : null}
        </div>
        <WorkspaceTerminal appId={app.id} />
      </section>
    </section>
  );
}
