import { useCallback, useEffect, useRef, useState } from 'react';
import { changedFiles, isEditableSourcePath, type AgentReply, type AppSummary, type Invoke, type WorkspaceSource } from '../../shared/contracts';
import { usePreviewChanges } from './preview.hooks';

export const tabs = ['Code', 'Diff', 'Preview'] as const;
type Tab = typeof tabs[number];
type Draft = { content: string; revision: WorkspaceSource['revision'] };

export function useAppNameEditor(app: AppSummary, renameApp: (id: string, name: string) => Promise<void>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusEditor = useCallback((node: HTMLInputElement | null) => { node?.focus(); node?.select(); }, []);
  function cancel() {
    if (saving) return;
    closeEditor();
  }
  function closeEditor() {
    setDraft(null);
    setError('');
    requestAnimationFrame(() => trigger.current?.focus());
  }
  async function save() {
    const name = draft?.trim();
    if (!name || saving) return;
    if (name === app.name) { closeEditor(); return; }
    setSaving(true);
    setError('');
    try {
      await renameApp(app.id, name);
      closeEditor();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not rename the app.');
    } finally { setSaving(false); }
  }
  return { draft, error, saving, trigger, focusEditor, cancel, save,
    start: () => setDraft(app.name), change: (value: string) => setDraft(value.slice(0, 80)) };
}

export function useWorkspace({ id, invoke }: { id: string; invoke: Invoke }) {
  const [snapshot, setSnapshot] = useState<WorkspaceSource | null>(null);
  const [tab, setTab] = useState<Tab>('Code');
  const [selectedPath, setPath] = useState<string>();
  const [draft, editDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [buildStatus, setBuildStatus] = useState('');
  const [buildError, setBuildError] = useState<{ message: string; revisionId: string }>();
  const previewConnection = usePreviewChanges(id);
  const { revision: previewRevision } = previewConnection;
  const readOnce = useRef(false);
  const preferredPath = snapshot?.platform === 'linked' ? 'packages/core/logic.ts' : snapshot?.platform === 'expo' ? 'src/App.tsx' : 'src/App.jsx';
  const files = snapshot?.files ?? {};
  const path = selectedPath ?? (Object.hasOwn(files, preferredPath) ? preferredPath
    : Object.keys(files).find(isEditableSourcePath) ?? preferredPath);

  const applySnapshot = useCallback((next: WorkspaceSource) => {
    setSnapshot((previous) => {
      if (previous && previous.revision.generation > next.revision.generation) return previous;
      if (!previous || next.changes.length) return next;
      const changes = previous.revision.generation === next.revision.generation
        ? previous.changes : changedFiles(previous.files, next.files);
      return { ...next, changes };
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void invoke('workspace.read_source', { id }, controller.signal).then((workspace) => {
      if (controller.signal.aborted) return;
      applySnapshot(workspace);
      if (!readOnce.current && Object.keys(workspace.files).length) setTab('Preview');
      readOnce.current = true;
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [applySnapshot, id, invoke, previewRevision]);

  const onReply = useCallback(({ workspace }: AgentReply) => {
    if (!workspace) return;
    applySnapshot(workspace);
    if (workspace.changes.length) {
      setBuildStatus(`Updated ${workspace.changes.length} file(s).`);
    }
  }, [applySnapshot]);

  function select(nextPath: string) {
    if (draft !== null && draft.content !== snapshot?.files[path]) {
      setError('Save or discard your edit before switching files.');
      return;
    }
    setPath(nextPath);
    editDraft(null);
    setError('');
  }

  function setDraft(content: string | null) {
    if (snapshot) editDraft((current) => content === null ? null : { content, revision: current?.revision ?? snapshot.revision });
  }

  async function save() {
    if (draft === null || saving) return;
    setSaving(true);
    setError('');
    try {
      const workspace = await invoke('workspace.save_file', { id, path, content: draft.content, revision: draft.revision });
      applySnapshot(workspace);
      editDraft(null);
      setBuildStatus(`Saved ${path}.`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function loadStarter() {
    if (busy) return;
    setBusy(true);
    setBuildStatus('');
    setError('');
    try {
      const workspace = await invoke('workspace.offline_todo', { id });
      onReply({ text: '', workspace });
      setTab('Preview');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runPreviewAction(tool: 'workspace.build' | 'workspace.refresh_preview') {
    if (busy || !snapshot) return;
    const { revisionId } = snapshot.revision;
    setBusy(true);
    setTab('Preview');
    setBuildStatus(tool === 'workspace.build' ? 'Building…' : 'Refreshing…');
    setError('');
    setBuildError(undefined);
    try {
      const { artifact } = await invoke(tool, { id });
      setBuildStatus(artifact ? (tool === 'workspace.build' ? 'Build complete.' : 'Preview refreshed.') : 'No files to preview yet.');
    } catch (failure) {
      setBuildStatus('');
      setBuildError({ message: (failure as Error).message, revisionId });
    } finally {
      setBusy(false);
    }
  }

  const currentBuildError = buildError?.revisionId === snapshot?.revision.revisionId ? buildError?.message : undefined;
  return { snapshot, tab, setTab, path, select, draft: draft?.content ?? null, setDraft, saving, save, error: error || currentBuildError || '',
    buildStatus, runPreviewAction, loadStarter, busy, previewConnection, onReply };
}
