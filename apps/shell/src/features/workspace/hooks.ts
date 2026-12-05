import { useCallback, useEffect, useState } from 'react';
import type { AgentReply, Invoke, WorkspaceSnapshot } from '../../shared/contracts';

export const tabs = ['Code', 'Diff', 'Preview'] as const;
type Tab = typeof tabs[number];
type Draft = { content: string; revision: WorkspaceSnapshot['revision'] };
type ProjectAction = 'workspace.build' | 'workspace.refresh_preview' | 'workspace.offline_todo';

export function useWorkspace({ id, invoke }: { id: string; invoke: Invoke }) {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>('Code');
  const [selectedPath, setPath] = useState<string>();
  const [draft, editDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [error, setError] = useState('');
  const [buildStatus, setBuildStatus] = useState('');
  const path = selectedPath ?? (snapshot?.platform === 'expo' ? 'src/App.tsx' : 'src/App.jsx');

  const applySnapshot = useCallback((next: WorkspaceSnapshot) => {
    setSnapshot((previous) => {
      if (previous && previous.revision.generation > next.revision.generation) return previous;
      return previous?.revision.revisionId === next.revision.revisionId && !next.changes.length
        ? { ...next, changes: previous.changes } : next;
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void invoke('workspace.read', { id }, controller.signal).then((workspace) => {
      if (controller.signal.aborted) return;
      applySnapshot(workspace);
      if (workspace.preview || workspace.expoPreviewUrl) setTab('Preview');
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [applySnapshot, id, invoke]);

  const onReply = useCallback(({ workspace }: AgentReply) => {
    if (!workspace) return;
    applySnapshot(workspace);
    if (workspace.preview || workspace.expoPreviewUrl) {
      setTab((current) => current === 'Diff' ? current : 'Preview');
      setPreviewKey((current) => current + 1);
    }
    if (workspace.changes.length) setBuildStatus(`Updated ${workspace.changes.length} file(s). Preview ready.`);
  }, [applySnapshot]);

  const onSettled = useCallback(() => {
    void invoke('workspace.read', { id }).then(applySnapshot).catch(() => {});
  }, [applySnapshot, id, invoke]);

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
      const workspace = await invoke('workspace.write_files', { id, files: { [path]: draft.content }, revision: draft.revision });
      applySnapshot(workspace);
      editDraft(null);
      setBuildStatus(`Saved ${path}. Preview ready.`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function runProjectAction(action: ProjectAction) {
    if (busy) return;
    setBusy(true);
    setBuildStatus('');
    setError('');
    try {
      const workspace = await invoke(action, { id });
      if (action === 'workspace.offline_todo') onReply({ text: '', workspace });
      else {
        applySnapshot(workspace);
        if (action === 'workspace.refresh_preview') setPreviewKey((current) => current + 1);
        setBuildStatus(workspace.preview || workspace.expoPreviewUrl ? 'Preview built successfully.' : 'Generate an app before building.');
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return { snapshot, tab, setTab, path, select, draft: draft?.content ?? null, setDraft, saving, save, error,
    buildStatus, runProjectAction, busy, previewKey, onReply, onSettled };
}
