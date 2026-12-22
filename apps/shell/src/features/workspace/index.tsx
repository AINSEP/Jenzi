import { memo, type ComponentType, type ReactNode } from 'react';
import { FileTree, formatRevisionTimestamp, RemixIcon, useFileTree } from '@jini-ai/ui';
import { fileDiff, type DiffRow } from '@jini-ai/ui/file-diff';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, Dialog, TextField } from '@jini-ai/ui-kit/react';
import { binaryUndoMessage, isEditableSourcePath, unverifiedUndoTitle, unverifiedUndoDescription, type AppSummary } from '../../shared/contracts';
import { tabs, useAgentWorkspaceUpdate, useAppNameEditor, useChangedFile, useCitedLines, useEditorGutter, useFilePaths, useShowPreview, useUndoDialog,
  type AgentWorkspaceUpdate, type useWorkspace } from './hooks';

type Model = ReturnType<typeof useWorkspace>;
type View = typeof tabs[number];
type EmptyPane = ComponentType<{ icon: string; children: ReactNode }>;
type UsePreview = (input: {
  faceControls: Model['faceControls'];
  active: boolean; phonePrompted: boolean; platform: AppSummary['platform']; showPreview: () => void;
}) => { pane: ReactNode; updating: boolean };

const tabIcons: Record<View, string> = { Code: 'code-s-slash-line', Diff: 'git-merge-line', Preview: 'window-line' };
const workbenchTabs = tabs.map((tab) => ({ id: tab, label: tab, icon: <RemixIcon name={tabIcons[tab]} size={16} /> }));

const treeHooks = { useFileTree };

function SourceEditor({ model, source, readOnly }: { model: Model; source: string; readOnly: boolean }) {
  const { gutter, syncScroll } = useEditorGutter();
  const editor = useCitedLines(model.lines);
  const lineNumbers = source.split('\n').map((_, index) => index + 1).join('\n');
  return <div className="source-editor">
    <pre ref={gutter} aria-hidden="true">{lineNumbers}</pre>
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
  return <section className="jini-revision-diff-card" aria-label={path}>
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

function ChangedFiles({ group, changes, selected }: {
  group: string; changes: { path: string }[]; selected: ReturnType<typeof useChangedFile>;
}) {
  return <ul className="diff-file-list">{changes.map(({ path }) => <li key={path}>
    <button type="button" aria-pressed={selected.group === group && selected.change?.path === path}
      onClick={() => selected.pick(group, path)}>{path}</button>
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
    {!!latest.length && <section aria-label="Latest changes">
      <h2>Latest changes</h2>
      <ChangedFiles group="latest" changes={latest} selected={selected} />
    </section>}
    {!!model.turns.length && <section aria-label="Recent AI turns">
      <h2>Recent AI turns</h2>
      <ul>{model.turns.map(turn => <li key={turn.turnId}>
        <time dateTime={turn.at}>{formatRevisionTimestamp({ value: turn.at })}</time>
        {' · '}{turn.undone ? <span>Undone</span> : turn.binaryEdit ? <span>{binaryUndoMessage}</span> : turn.untrackedNativeEdit
          ? <span>Can't undo: edited outside Jenzi's tracking</span> : <Button variant="secondary" disabled={model.undoing}
          onPress={() => void model.undoTurn(turn.turnId)}>Undo</Button>}
        <ChangedFiles group={turn.turnId} changes={turn.changes} selected={selected} />
      </li>)}</ul>
    </section>}
    {model.turnStatus && <p role="status">{model.turnStatus}</p>}
    {selected.change && <FileComparison key={selected.group + ':' + selected.change.path} {...selected.change} />}</div>;
}

export function AppName({ app, renameApp, as: Name = 'h1' }: {
  app: AppSummary; renameApp: (id: string, name: string) => Promise<void>; as?: 'h1' | 'div';
}) {
  const { draft, error, saving, trigger, focusEditor, start, change, cancel, save } = useAppNameEditor(app, renameApp);

  return draft === null ? <Name>
    <button className="workspace-app-name" type="button" ref={trigger} title="Rename app" onClick={start}>{app.name} <RemixIcon name="edit-line" size={16} /></button>
  </Name> : <form className="workspace-rename" onSubmit={(event) => {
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
    <Button variant="secondary" type="submit" disabled={saving}>Save</Button>
    {error && <span className="page-error" role="alert">{error}</span>}
  </form>;
}

export function Workspace({ app, agentUpdate, renameApp, useWorkspaceHook, usePreview, EmptyPane, terminal, publication }: {
  app: AppSummary; terminal: ReactNode; publication?: ReactNode; agentUpdate?: AgentWorkspaceUpdate;
  renameApp: (id: string, name: string) => Promise<void>; useWorkspaceHook: () => Model;
  usePreview: UsePreview; EmptyPane: EmptyPane;
}) {
  const model = useWorkspaceHook();
  const { onReply, setTab, phonePrompted } = model;
  const showPreview = useShowPreview(setTab);
  const preview = usePreview({ faceControls: model.faceControls, active: model.tab === 'Preview', phonePrompted,
    platform: model.snapshot?.platform ?? app.platform, showPreview });
  useAgentWorkspaceUpdate({ agentUpdate, onReply });
  return (
    <section className="workspace-page">
      <header className="workspace-heading">
        <a className="text-link" href="/apps">Apps</a>
        <RemixIcon name="arrow-right-s-line" size={15} /><AppName app={app} renameApp={renameApp} />
        {publication}
      </header>
      <section className="workbench" aria-label="Workbench">
        <TabBar tabs={workbenchTabs} activeId={model.landing ? '' : model.tab} ariaLabel="Workbench views"
          onChange={(id) => { const tab = tabs.find((tab) => tab === id); if (tab) model.setTab(tab); }} />
        {model.error && <p role="alert" className="page-error workbench-error">{model.error}</p>}
        {model.landing && <div className="workbench-body"><EmptyPane icon="file-code-line"><span role="status">Loading…</span></EmptyPane></div>}
        <div className="workbench-body" role="tabpanel" aria-label="Code" hidden={model.landing || model.tab !== 'Code'}><Code model={model} EmptyPane={EmptyPane} /></div>
        <div className="workbench-body" role="tabpanel" aria-label="Diff" hidden={model.tab !== 'Diff'}>
          {model.tab === 'Diff' && <Diff model={model} EmptyPane={EmptyPane} />}
        </div>
        {preview.pane}
        <div className="workspace-foot"><div className="workspace-actions">
          {model.snapshot?.platform === 'react' && !Object.keys(model.snapshot.files).length
            ? <Button variant="secondary" disabled={model.busy} onPress={() => void model.loadStarter()}>Use offline todo starter</Button>
            : <>
              <Button variant="secondary" disabled={model.busy || preview.updating || !model.snapshot}
                onPress={() => void model.runPreviewAction('workspace.build')}>Run build</Button>
              <Button variant="secondary" disabled={model.faceControls.disabled || !model.snapshot}
                onPress={() => void model.runTests()}>Run tests</Button>
              <Button variant="secondary" disabled={model.busy || preview.updating || !model.snapshot}
                onPress={() => void model.runPreviewAction('workspace.refresh_preview')}>Refresh preview</Button>
              {model.snapshot?.files['package.json'] && <Button variant="secondary"
                disabled={model.faceControls.disabled || preview.updating}
                onPress={() => void model.checkCode()}>{model.hasChecks ? 'Check code' : 'Add code checks'}</Button>}
              {model.checkStatus && <pre className="code-check-result"
                role={model.checkStatus.ok ? 'status' : 'alert'}>{model.checkStatus.output}</pre>}
            </>}
          {(model.tab !== 'Preview' && preview.updating) || model.buildStatus
            ? <span role="status" className="build-status">{model.tab !== 'Preview' && preview.updating ? 'Updating…' : model.buildStatus}</span> : null}
        </div>{terminal}</div>
        {model.testReview && <Dialog open title="Run this app’s tests?" closeLabel="Cancel"
          onClose={() => void model.runTests(model.testReview?.token, true)}>
          <p>{model.testWarning}</p>
          <p>{model.testReview.app} · Saved version <code>{model.testReview.revision}</code></p>
          <p>Test command <code>{model.testReview.script}</code></p>
          <ul>{model.testReview.tests.map(path => <li key={path}>{path}</li>)}</ul>
          <Button variant="primary" disabled={model.faceControls.disabled}
            onPress={() => void model.runTests(model.testReview?.token)}>Trust and run</Button>
        </Dialog>}
      </section>
    </section>
  );
}
