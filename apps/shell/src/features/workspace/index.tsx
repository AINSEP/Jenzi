import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { buildSrcDoc } from '@jini-ai/ui/renderers';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button } from '@jini-ai/ui-kit/react';
import { PageHeader } from '../../shared/PageHeader';
import { workspacePath } from '../../shared/paths';
import { tabs, type useWorkspace } from './hooks';
import { WorkspaceTerminal } from './terminal';

export { useWorkspace } from './hooks';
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
  const sourcePaths = paths.filter((path) => path.startsWith('src/'));
  const content = files[model.path];
  const readOnly = !model.path.startsWith('src/');
  return (
    <div className="code-pane">
      <section className="file-tree" aria-label="Project files">
        <h2 className="workbench-label">Files</h2>
        {sourcePaths.length > 0 && <details open><summary><RemixIcon name="folder-3-line" size={15} /> src</summary>
          {sourcePaths.map((path) => <FileButton key={path} path={path} model={model} />)}</details>}
        {paths.filter((path) => !path.startsWith('src/')).map((path) => <FileButton key={path} path={path} model={model} />)}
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

function PaneEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="panel-empty"><RemixIcon name={icon} size={23} /><p>{children}</p></div>;
}

function Diff({ model }: { model: Model }) {
  const changes = model.snapshot?.changes ?? [];
  if (!changes.length) return <PaneEmpty icon="git-merge-line">No changes in this session.</PaneEmpty>;
  return <div className="diff-pane">{changes.map(({ path, before, after }) => <section key={path}>
    <h2>{path} <span>{before === null ? 'Added' : 'Modified'}</span></h2>
    <div className="diff-files">
      {before !== null && <div><div className="diff-caption diff-before">Before</div><pre>{before}</pre></div>}
      <div><div className="diff-caption diff-after">After</div><pre>{after}</pre></div>
    </div>
  </section>)}</div>;
}

function ExpoPhone({ url }: { url: string }) {
  return <div className="expo-preview">
    <div className="expo-phone">
      <iframe title="React Native / Expo preview" src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" />
    </div>
  </div>;
}

export function ExpoPreviewPage({ id, name, useWorkspaceHook }: { id: string; name: string; useWorkspaceHook: () => Model }) {
  const { snapshot, error } = useWorkspaceHook();
  return <section className="jini-page expo-page">
    <PageHeader title="React Native / Expo preview" description={name}
      actions={<a className="text-link" href={workspacePath(id)}>Open workspace</a>} />
    {snapshot?.expoPreviewUrl ? <ExpoPhone url={snapshot.expoPreviewUrl} />
      : <PaneEmpty icon="smartphone-line">{error || snapshot?.previewError || (snapshot ? 'Build the Expo app in its workspace to see a preview.' : 'Loading preview…')}</PaneEmpty>}
  </section>;
}

export function Workspace({ id, name, agentUpdate, useWorkspaceHook }: {
  id: string;
  name: string; agentUpdate?: { reply?: Parameters<Model['onReply']>[0] }; useWorkspaceHook: () => Model;
}) {
  const model = useWorkspaceHook();
  const { onReply, onSettled } = model;
  const appliedUpdate = useRef(agentUpdate);
  useEffect(() => {
    if (!agentUpdate || appliedUpdate.current === agentUpdate) return;
    appliedUpdate.current = agentUpdate;
    if (agentUpdate.reply) onReply(agentUpdate.reply);
    else onSettled();
  }, [agentUpdate, onReply, onSettled]);
  const html = model.snapshot?.preview;
  const preview = useMemo(() => html ? buildSrcDoc({ html }, {
    csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
  }) : null, [html]);
  return (
    <section className="workspace-page">
      <header className="workspace-heading">
        <a className="text-link" href="/apps">Apps</a>
        <RemixIcon name="arrow-right-s-line" size={15} /><h1>{name}</h1>
      </header>
      <section className="workbench" aria-label="Workbench">
        <TabBar tabs={workbenchTabs} activeId={model.tab} ariaLabel="Workbench views"
          onChange={(id) => { const tab = tabs.find((tab) => tab === id); if (tab) model.setTab(tab); }} />
        {model.error && <p role="alert" className="page-error workbench-error">{model.error}</p>}
        <div className="workbench-body" role="tabpanel" aria-label="Code" hidden={model.tab !== 'Code'}><Code model={model} /></div>
        <div className="workbench-body" role="tabpanel" aria-label="Diff" hidden={model.tab !== 'Diff'}><Diff model={model} /></div>
        <div className="workbench-body" role="tabpanel" aria-label="Preview" hidden={model.tab !== 'Preview'}>
          {model.snapshot?.expoPreviewUrl ? <ExpoPhone key={model.previewKey} url={model.snapshot.expoPreviewUrl} />
            : preview ? <iframe key={model.previewKey} title="React app preview" srcDoc={preview} sandbox="allow-scripts" referrerPolicy="no-referrer" />
              : <PaneEmpty icon="window-line">{model.snapshot?.previewError ?? 'Build an app to see a preview.'}</PaneEmpty>}
        </div>
        <div className="workspace-actions">
          {model.snapshot?.platform === 'react' && !Object.keys(model.snapshot.files).length
            ? <Button variant="ghost" disabled={model.busy} onPress={() => void model.runProjectAction('workspace.offline_todo')}>Use offline todo starter</Button>
            : <>
              <Button variant="ghost" disabled={model.busy || !model.snapshot} onPress={() => void model.runProjectAction('workspace.build')}>Run build</Button>
              <Button variant="ghost" disabled={model.busy || !model.snapshot} onPress={() => void model.runProjectAction('workspace.refresh_preview')}>Refresh preview</Button>
            </>}
          {model.buildStatus && <span role="status" className="build-status">{model.buildStatus}</span>}
        </div>
        <WorkspaceTerminal appId={id} />
      </section>
    </section>
  );
}
