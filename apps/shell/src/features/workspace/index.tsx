import { PageHeader } from '@jini-ai/admin/react/shell';
import { memo, type ComponentProps, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { CodeWithLines, FileTree, formatRevisionTimestamp, RemixIcon, useFileTree } from '@jini-ai/ui';
import { fileDiff, type DiffRow } from '@jini-ai/ui/file-diff';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, Dialog, Menu, TextField } from '@jini-ai/ui-kit/react';
import { binaryUndoMessage, isEditableSourcePath, unverifiedUndoTitle, unverifiedUndoDescription, type AppSummary } from '../../shared/contracts';
import { tabs, useAgentWorkspaceUpdate, useAppNameEditor, useChangedFile, useCitedLines, useCodeHighlighter, useEditorBackdrop, useFilePaths, useFirstChange, useShowPreview, useUndoDialog, useWorkspaceDialog,
  type AgentWorkspaceUpdate, type useWorkspace } from './hooks';

type Model = ReturnType<typeof useWorkspace>;
type View = typeof tabs[number];
type EmptyPane = ComponentType<{ icon: string; children: ReactNode }>;
type UsePreview = (input: {
  faceControls: Model['faceControls'];
  active: boolean; phonePrompted: boolean; platform: AppSummary['platform']; showPreview: () => void;
  /** The Preview toolbar's Refresh button; absent while there is nothing to build. */
  refresh?: { disabled: boolean; run: () => void };
}) => { pane: ReactNode; updating: boolean };

export type WorkspaceAction = ComponentProps<typeof Menu>['items'][number];

/** What the composition adds to the workspace: header menu entries, status-bar text, and source downloads. */
export type WorkspacePublicationSlot = { actions: readonly WorkspaceAction[]; status?: ReactNode; downloads?: ReactNode };

const tabIcons: Record<View, string> = { Code: 'code-s-slash-line', Diff: 'git-merge-line', Preview: 'window-line' };
const workbenchTabs = tabs.map((tab) => ({ id: tab, label: tab, icon: <RemixIcon name={tabIcons[tab]} size={16} /> }));

const treeHooks = { useFileTree };

function SourceEditor({ model, source, readOnly }: { model: Model; source: string; readOnly: boolean }) {
  const { backdrop, syncScroll } = useEditorBackdrop();
  const editor = useCitedLines(model.lines);
  const { highlighter, language } = useCodeHighlighter(model.path);
  const digits = String(source.split('\n').length).length;
  // The textarea does the editing with its text transparent; the layer behind it draws the same text in colour,
  // or plain while colouring is pending or unavailable.
  return <div className="source-editor" style={{ '--editor-digits': digits } as CSSProperties}>
    <div ref={backdrop} className="source-backdrop" aria-hidden="true">
      <CodeWithLines text={source} language={language} highlighter={highlighter} />
    </div>
    <textarea ref={editor} aria-label={`Editor for ${model.path}`} spellCheck={false} wrap="off"
      readOnly={readOnly || model.saving} value={source}
      onScroll={syncScroll}
      onChange={(event) => model.setDraft(event.target.value)} />
  </div>;
}

function Code({ model, EmptyPane }: { model: Model; EmptyPane: EmptyPane }) {
  const files = model.snapshot?.files;
  const assets = model.snapshot?.assets;
  const paths = useFilePaths(files, assets);
  const asset = assets?.[model.path];
  const content = files?.[model.path];
  const readOnly = !isEditableSourcePath(model.path);
  const { loading } = model;
  return (
    <div className="code-pane">
      <section className="file-tree" aria-label="Project files">
        <h2 className="workbench-label">Files</h2>
        {paths.length > 0 && <FileTree key={model.treeKey} label="Project files" hooks={treeHooks} paths={paths}
          selectedPath={content === undefined && !asset ? null : model.path} onOpen={({ path }) => model.select(path)}
          rowAttributes={assets && (({ rows }) => rows.map(({ path }) => ({
            'data-asset-size': assets[path] ? `${assets[path].size} bytes` : undefined,
          })))} />}
        {!paths.length && (loading ? <p role="status">Loading files…</p> : <p>No files yet</p>)}
      </section>
      {content === undefined ? <EmptyPane icon="file-code-line">{asset
        ? <><div>{model.path}</div><div>{asset.size} bytes</div></>
        : loading ? 'Opening your files…' : 'Generated files appear here.'}</EmptyPane> : <div className="editor">
        <header>
          <span className="editor-path" title={model.path}>{model.path}</span>
          {asset && <span className="editor-status">{asset.size} bytes</span>}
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
  const dialog = useUndoDialog();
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

function FileLines({ rows, side }: { rows: DiffRow[]; side: 'left' | 'right' }) {
  return <pre>{rows.map((row, index) => {
    const line = row[side];
    return <span key={index} className={row.changed && line ? 'diff-line changed' : 'diff-line'}
      data-number={line?.line} data-mark={row.changed && line ? (side === 'left' ? '−' : '+') : ''}>{line?.text}</span>;
  })}</pre>;
}

// Jini's RevisionDiffCard is for pending proposals. These bytes already landed, so the only
// action belongs to the saved turn. Keep exact before/after text selectable in each column.
const FileComparison = memo(function FileComparison({ path, before, after }: { path: string; before: string | null; after: string | null }) {
  const { rows, bounded, added, removed } = fileDiff(before, after);
  const section = useFirstChange();
  return <section ref={section} className="jini-revision-diff-card" aria-label={path}>
    <div className="jini-revision-diff-card__head">
      <h2>{path} <span>{before === null ? 'Added' : after === null ? 'Removed' : 'Modified'}</span></h2>
      {bounded ? <small>Large change · showing full files</small> : <small>+{added} −{removed}</small>}
    </div>
    <div className="jini-revision-diff-card__diff diff-files">
      {before !== null && <div><div className="diff-caption diff-before">Before</div>
        {bounded ? <pre>{before}</pre> : <FileLines rows={rows} side="left" />}</div>}
      {after !== null && <div><div className="diff-caption diff-after">After</div>
        {bounded ? <pre>{after}</pre> : <FileLines rows={rows} side="right" />}</div>}
    </div>
  </section>;
});

/** File name first, its folder under it; each keeps to one line and the full path stays the button's name. */
function FilePathLabel({ path }: { path: string }) {
  const cut = path.lastIndexOf('/');
  return <><span className="diff-file-name">{path.slice(cut + 1)}</span>
    {cut > 0 && <span className="diff-file-folder">{path.slice(0, cut)}</span>}</>;
}

function ChangedFiles({ group, changes, selected }: {
  group: string; changes: { path: string }[]; selected: ReturnType<typeof useChangedFile>;
}) {
  return <ul className="diff-file-list">{changes.map(({ path }) => <li key={path}>
    <button type="button" aria-pressed={selected.group === group && selected.change?.path === path}
      aria-label={path} title={path}
      onClick={() => selected.pick(group, path)}><FilePathLabel path={path} /></button>
  </li>)}</ul>;
}

function Diff({ model, EmptyPane }: { model: Model; EmptyPane: EmptyPane }) {
  const session = model.snapshot?.changes ?? [];
  // A save or build outside an AI turn has no turn to list it under.
  const latest = session.every(change => model.turns[0]?.changes.some(row => row.path === change.path && row.after === change.after))
    ? [] : session;
  const selected = useChangedFile([{ id: 'latest', changes: latest },
    ...model.turns.map(turn => ({ id: turn.turnId, changes: turn.changes }))]);
  if (!latest.length && !model.turns.length && !model.turnStatus) return <EmptyPane icon="git-merge-line">No changes in this session.</EmptyPane>;
  return <div className="diff-pane">
    {model.undoOffer && <UndoConfirmation model={model} offer={model.undoOffer} />}
    <div className="diff-list">
      {model.turnStatus && <p role="status">{model.turnStatus}</p>}
      {!!latest.length && <section aria-label="Latest changes">
        <h2>Latest changes</h2>
        <ChangedFiles group="latest" changes={latest} selected={selected} />
      </section>}
      {!!model.turns.length && <section aria-label="Recent AI turns">
        <h2>Recent AI turns</h2>
        <ul className="diff-turns">{model.turns.map(turn => <li key={turn.turnId}>
          <div className="diff-turn-head">
            <time dateTime={turn.at}>{formatRevisionTimestamp({ value: turn.at })}</time>
            {turn.undone ? <span>Undone</span> : turn.binaryEdit ? <span>{binaryUndoMessage}</span> : turn.untrackedNativeEdit
              ? <span>Can't undo: edited outside Jenzi's tracking</span> : <Button variant="ghost" disabled={model.undoing}
              onPress={() => void model.undoTurn(turn.turnId)}>Undo</Button>}
          </div>
          <ChangedFiles group={turn.turnId} changes={turn.changes} selected={selected} />
        </li>)}</ul>
      </section>}
    </div>
    <div className="diff-view">
      {selected.change && <FileComparison key={selected.group + ':' + selected.change.path} {...selected.change} />}
    </div>
  </div>;
}

export function AppName({ app, renameApp, as: Name = 'h1' }: {
  app: AppSummary; renameApp: (id: string, name: string) => Promise<void>; as?: 'h1' | 'div';
}) {
  const editor = useAppNameEditor(app, renameApp);
  return editor.draft === null ? <Name>
    <button className="workspace-app-name" type="button" ref={editor.trigger} title="Rename app" onClick={editor.start}>{app.name} <RemixIcon name="edit-line" size={16} /></button>
  </Name> : <RenameForm editor={editor} />;
}

function RenameForm({ editor }: { editor: ReturnType<typeof useAppNameEditor> }) {
  const { draft, error, saving, focusEditor, change, cancel, save } = editor;
  return <form className="workspace-rename" onSubmit={(event) => {
    event.preventDefault();
    void save();
  }} onKeyDown={(event) => {
    if (event.key !== 'Escape' || saving) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }}>
    <TextField label="Rename app" ref={focusEditor}
      value={draft ?? ''} onValueChange={({ value }) => change(value)} disabled={saving} />
    <Button variant="secondary" type="submit" disabled={saving}>Save</Button>
    {error && <span className="page-error" role="alert">{error}</span>}
  </form>;
}

/** One primary build action, with every other action in the menu beside it. */
function HeaderActions({ model, updating, publication, openDownloads }: {
  model: Model; updating: boolean; publication?: WorkspacePublicationSlot; openDownloads: () => void;
}) {
  const starter = model.snapshot?.platform === 'react' && !Object.keys(model.snapshot.files).length;
  const items: WorkspaceAction[] = [
    ...(starter ? [] : [{ id: 'tests', label: 'Run tests', disabled: model.faceControls.disabled || !model.snapshot,
      onPress: () => void model.runTests() }]),
    ...(!starter && model.snapshot?.files['package.json'] ? [{ id: 'check', label: model.hasChecks ? 'Check code' : 'Add code checks',
      disabled: model.faceControls.disabled || updating, onPress: () => void model.checkCode() }] : []),
    ...(publication?.downloads ? [{ id: 'download', label: 'Download source…', onPress: openDownloads }] : []),
    ...(publication?.actions ?? []),
  ];
  return <div className="workspace-actions">
    {starter
      ? <Button variant="primary" disabled={model.busy} onPress={() => void model.loadStarter()}>Use offline todo starter</Button>
      : <Button variant="primary" disabled={model.busy || updating || !model.snapshot}
        onPress={() => void model.runPreviewAction('workspace.build')}>Run build</Button>}
    {items.length > 0 && <Menu label="More actions" className="workspace-more" items={items} />}
  </div>;
}

/** The latest check or build result. Long check output is one line here and opens in full on request. */
function WorkspaceResult({ model, updating, openOutput }: { model: Model; updating: boolean; openOutput: () => void }) {
  const check = model.checkStatus;
  const status = model.tab !== 'Preview' && updating ? 'Updating…' : model.buildStatus;
  return <>
    {check && <div className="workspace-result">
      <pre className="code-check-result" role={check.ok ? 'status' : 'alert'}>{check.output}</pre>
      {(check.output.trim().includes('\n') || check.output.length > 80) && <Button variant="ghost" onPress={openOutput}>Details</Button>}
    </div>}
    {status && <span role="status" className="build-status" title={status}>{status}</span>}
  </>;
}

function TestReviewDialog({ model }: { model: Model }) {
  const review = model.testReview;
  if (!review) return null;
  return <Dialog open className="workspace-dialog" title="Run this app’s tests?" closeLabel="Cancel"
    onClose={() => void model.runTests(review.token, true)}>
    <p>{model.testWarning}</p>
    <p>{review.app} · Saved version <code>{review.revision}</code></p>
    <p>Test command <code>{review.script}</code></p>
    <ul>{review.tests.map(path => <li key={path}>{path}</li>)}</ul>
    <Button variant="primary" disabled={model.faceControls.disabled}
      onPress={() => void model.runTests(review.token)}>Trust and run</Button>
  </Dialog>;
}

export function Workspace({ app, agentUpdate, renameApp, useWorkspaceHook, usePreview, EmptyPane, terminal, publication }: {
  app: AppSummary; terminal: ReactNode; publication?: WorkspacePublicationSlot; agentUpdate?: AgentWorkspaceUpdate;
  renameApp: (id: string, name: string) => Promise<void>; useWorkspaceHook: () => Model;
  usePreview: UsePreview; EmptyPane: EmptyPane;
}) {
  const model = useWorkspaceHook();
  const { onReply, setTab, phonePrompted } = model;
  const showPreview = useShowPreview(setTab);
  const starter = model.snapshot?.platform === 'react' && !Object.keys(model.snapshot.files).length;
  const preview = usePreview({ faceControls: model.faceControls, active: model.tab === 'Preview', phonePrompted,
    platform: model.snapshot?.platform ?? app.platform, showPreview,
    refresh: starter ? undefined : { disabled: model.busy || !model.snapshot,
      run: () => void model.runPreviewAction('workspace.refresh_preview') } });
  useAgentWorkspaceUpdate({ agentUpdate, onReply });
  const dialogs = useWorkspaceDialog();
  const rename = useAppNameEditor(app, renameApp);
  return (
    <section className="workspace-page">
      <div className="workspace-page-heading" onClick={event => {
        if (rename.draft === null && event.target instanceof HTMLElement && event.target.matches('h1')) rename.start();
      }}>
        <PageHeader title={app.name} actions={rename.draft === null
          ? <button type="button" className="workspace-app-name" ref={rename.trigger} onClick={rename.start}>
            <RemixIcon name="edit-line" size={16} /> Rename app
          </button>
          : <RenameForm editor={rename} />} />
      </div>
      <section className="workbench" aria-label="Workbench">
        <header className="workspace-heading">
          <a className="text-link workspace-apps-link" href="/apps">Apps</a>
          <TabBar tabs={workbenchTabs} activeId={model.landing ? '' : model.tab} ariaLabel="Workbench views"
            onChange={(id) => { const tab = tabs.find((tab) => tab === id); if (tab) model.setTab(tab); }} />
          <HeaderActions model={model} updating={preview.updating} publication={publication}
            openDownloads={() => dialogs.open('download')} />
        </header>
        {model.error && <div role="alert" className="page-error workbench-error">
          <span>{model.error}</span>
          {model.retry && <Button variant="secondary" onPress={model.retry}>Try again</Button>}
        </div>}
        {model.landing && <div className="workbench-body"><EmptyPane icon="file-code-line"><span role="status">Loading…</span></EmptyPane></div>}
        <div className="workbench-body" role="tabpanel" aria-label="Code" hidden={model.landing || model.tab !== 'Code'}><Code model={model} EmptyPane={EmptyPane} /></div>
        <div className="workbench-body" role="tabpanel" aria-label="Diff" hidden={model.tab !== 'Diff'}>
          {model.tab === 'Diff' && <Diff model={model} EmptyPane={EmptyPane} />}
        </div>
        {preview.pane}
        {/* The terminal sits in the status bar; its open drawer wraps onto its own line above it. */}
        <footer className="workspace-status">
          <WorkspaceResult model={model} updating={preview.updating} openOutput={() => dialogs.open('output')} />
          {publication?.status}
          {terminal}
        </footer>
        <TestReviewDialog model={model} />
        {dialogs.dialog === 'download' && publication?.downloads && <Dialog open className="workspace-dialog" title="Download source" onClose={dialogs.close}>
          <div className="workspace-downloads">{publication.downloads}</div>
        </Dialog>}
        {dialogs.dialog === 'output' && model.checkStatus && <Dialog open className="workspace-dialog" title="Code check result" onClose={dialogs.close}>
          <pre className="workspace-output">{model.checkStatus.output}</pre>
        </Dialog>}
      </section>
    </section>
  );
}
