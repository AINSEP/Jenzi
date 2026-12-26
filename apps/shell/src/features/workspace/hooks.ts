import { FetchQueryCache } from '@jini-ai/core/fetch';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactEventHandler } from 'react';
import { createCodeHighlighter, type CodeHighlighter } from '@jini-ai/ui/renderers';
import { usePageDetails } from '../../app/page-context';
import type { AppTestReview, WorkspaceTestPort } from './ports';
import { appKind, buildCheck, changedFiles, isEditableSourcePath, appFaces, reactSources, sourceLayout, sourceLayouts, type AgentReply, type AppSummary, type Invoke, type WorkspaceSource, type WorkspaceTurn } from '../../shared/contracts';
import { lineSelection, workspaceLandingPath, workbenchTab, workbenchTabId, workbenchTabs } from '../../shared/shell-pages';

export { workbenchTabs as tabs };

/** Browser wording for "the request never reached the server" (Chrome, Safari, Firefox). */
const isConnectionFailure = (message: string) => /failed to fetch|load failed|networkerror/i.test(message);
type Tab = typeof workbenchTabs[number];
type Draft = { content: string; revision: WorkspaceSource['revision'] };

type ChangeGroup = { id: string; changes: WorkspaceSource['changes'] };

/** Diff shows one file at a time: the picked one, else the first file of the newest change. */
export function useChangedFile(groups: ChangeGroup[]) {
  const [picked, setPicked] = useState<{ group: string; path: string }>();
  const pickedChange = groups.find(group => group.id === picked?.group)?.changes.find(({ path }) => path === picked?.path);
  const first = groups.find(group => group.changes.length);
  return { group: pickedChange ? picked?.group : first?.id, change: pickedChange ?? first?.changes[0],
    pick: (group: string, path: string) => setPicked({ group, path }) };
}

/** A file opens at its first change. Both sides have one element per aligned row, so one index places them both. */
export function useFirstChange() {
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panes = [...section.current?.querySelectorAll<HTMLElement>('.diff-files pre') ?? []];
    const starts = panes.map(pane => [...pane.children].findIndex(row => row.classList.contains('changed'))).filter(index => index >= 0);
    if (!starts.length) return;
    const first = Math.min(...starts);
    for (const pane of panes) {
      // Stacked sides scroll by themselves; side by side they share the diff view's scroller.
      const scroller = pane.scrollHeight > pane.clientHeight + 1 ? pane : pane.closest('.diff-view');
      const row = pane.children[first];
      if (scroller && row) scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
    }
  }, []);
  return section;
}

/** The Code tab lists exactly the files in the current snapshot. */
export function useFilePaths(files: WorkspaceSource['files'] | undefined, assets?: WorkspaceSource['assets']) {
  return useMemo(() => [...new Set([...Object.keys(files ?? {}), ...Object.keys(assets ?? {})])], [files, assets]);
}

/** Any build action can land the owner on the Preview tab in one click. */
export function useShowPreview(setTab: (tab: Tab) => void) {
  return useCallback(() => setTab('Preview'), [setTab]);
}

/** The line numbers and coloured text sit behind the textarea and follow its scroll in both directions. */
export function useEditorBackdrop() {
  const backdrop = useRef<HTMLDivElement>(null);
  const syncScroll: ReactEventHandler<HTMLTextAreaElement> = event => {
    if (!backdrop.current) return;
    backdrop.current.scrollTop = event.currentTarget.scrollTop;
    backdrop.current.scrollLeft = event.currentTarget.scrollLeft;
  };
  return { backdrop, syncScroll };
}

const languages: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', mts: 'typescript', tsx: 'tsx',
  html: 'html', vue: 'html', css: 'css', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml', sh: 'shell', sql: 'sql', xml: 'xml', svg: 'xml',
};

const jiniHighlighter = createCodeHighlighter();
const colorScheme = () => document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light';
function watchColorScheme(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
  return () => observer.disconnect();
}

// jini-first: glue — Jini picks its syntax theme from `data-theme` or the system setting, Jenzi marks the mode with
// `data-color-scheme`. The attribute is set only while Jini reads it (synchronously, before its first await).
function highlighterFor(scheme: 'light' | 'dark'): CodeHighlighter {
  return { highlight: (input, options) => {
    const root = document.documentElement;
    const before = root.getAttribute('data-theme');
    root.setAttribute('data-theme', scheme);
    const result = jiniHighlighter.highlight(input, options);
    if (before === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', before);
    return result;
  } };
}

/** Syntax colours for one file, redone when the app switches between light and dark. */
export function useCodeHighlighter(path: string) {
  const scheme = useSyncExternalStore(watchColorScheme, colorScheme);
  const highlighter = useMemo(() => highlighterFor(scheme), [scheme]);
  return { highlighter, language: languages[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] };
}

export function useCitedLines(lines?: string | null) {
  const editor = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = editor.current;
    const selection = field && lines && lineSelection(field.value, lines);
    if (!field || !selection) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(selection.from, selection.to);
    field.scrollTop = Math.max(0, selection.first - 3) * parseFloat(getComputedStyle(field).lineHeight);
  }, [lines]);
  return editor;
}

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
    if (saving) return;
    if (!name) return setError('Enter an app name.');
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

// The routed shell can remount the workspace while it is opening. Share only
// the in-flight source request across those mounts; every later open reads fresh.
const openingSources = new FetchQueryCache({
  clock: { nowMs: Date.now },
  scheduler: {
    schedule: ({ callback, delayMs }) => window.setTimeout(callback, delayMs),
    cancel: ({ handle }) => window.clearTimeout(handle as number),
  },
});

export function useWorkspace({ id, invoke, tests, route, replaceRoute, initialWorkspace, previewRevision, sourceChange }: {
  tests: WorkspaceTestPort;
  id: string; invoke: Invoke; route?: string; replaceRoute?: (path: string) => void; initialWorkspace?: WorkspaceSource; previewRevision: number;
  sourceChange?: { key: string; generation?: number };
}) {
  const query = new URLSearchParams(route?.split('?')[1]);
  const landingFile = query.get('file') ?? undefined;
  const landingTab = workbenchTab(query.get('tab')) ?? (landingFile ? 'Code' : undefined);
  const phonePrompted = landingTab === 'Preview' && query.get('phone') === '1';
  // The result may open Diff from a panel where this workspace was not mounted.
  const [snapshot, setSnapshot] = useState<WorkspaceSource | null>(() => initialWorkspace ?? null);
  const [tab, showTab] = useState<Tab>(landingTab ?? 'Code');
  const [selectedPath, setPath] = useState(landingFile);
  const [treeKey, setTreeKey] = useState(0);
  const [drafts, editDrafts] = useState<ReadonlyMap<string, Draft>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A failed background read stays retryable, and the next good read removes its message.
  const [readError, setReadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setError(''); setAttempt(count => count + 1); }, []);
  const readSucceeded = useCallback(() => {
    setReadError(failed => {
      setError(current => current && (current === failed || isConnectionFailure(current)) ? '' : current);
      return '';
    });
    setBuildError(current => current && isConnectionFailure(current.message) ? undefined : current);
  }, []);
  const readFailed = useCallback((message: string) => { setReadError(message); setError(message); }, []);
  const [buildStatus, setBuildStatus] = useState('');
  const [checkResult, setCheckResult] = useState<{ id: string; revision: string; ok: boolean; output: string }>();
  const [testReview, setTestReview] = useState<AppTestReview>();
  const [turns, setTurns] = useState<WorkspaceTurn[]>([]);
  const [undoing, setUndoing] = useState(false);
  const [undoOffer, setUndoOffer] = useState<{ turnId: string; paths: string[]; token: string }>();
  const [turnStatus, setTurnStatus] = useState('');
  const [buildError, setBuildError] = useState<{ message: string; revisionId: string }>();
  const readOnce = useRef(false);
  const pickedTab = useRef(Boolean(landingTab));
  // With no tab in the route, the landing tab depends on whether the app has files.
  const [tabKnown, setTabKnown] = useState(Boolean(landingTab));
  const landing = !tabKnown && !landingTab;
  const files = snapshot?.files ?? {};
  // Both apps made before slice 2 keep their core in packages/core.
  const preferredPath = snapshot?.platform === 'linked' ? (Object.hasOwn(files, 'packages/core/logic.ts') ? 'packages/core/logic.ts' : 'core/logic.ts')
    : snapshot?.platform === 'vue' ? 'src/main.js'
      : snapshot?.platform === 'expo' ? sourceLayouts[sourceLayout(Object.keys(files))].expo.app : reactSources(Object.keys(files)).app;
  const webEntry = reactSources(Object.keys(files)).entry;
  const path = selectedPath ?? (Object.hasOwn(files, preferredPath) ? preferredPath
    : Object.hasOwn(files, webEntry) ? webEntry : Object.keys(files).find(isEditableSourcePath) ?? preferredPath);
  const draft = drafts.get(path);
  const file = tab === 'Code' && Object.hasOwn(files, path) ? path : undefined;
  usePageDetails(route ?? workspaceLandingPath(id), { appId: id, tab: workbenchTabId(tab), file, selection: file ? { type: 'file', id: file } : undefined });

  useLayoutEffect(() => {
    if (!landingTab) return;
    pickedTab.current = true;
    showTab(landingTab);
    if (landingFile) {
      setPath(landingFile);
      // Explicit folder collapses override Jini's auto-reveal. Reset only the tree
      // on a file link, preserving keyboard focus and toggles for ordinary selections.
      setTreeKey(key => key + 1);
    }
  }, [route, landingTab, landingFile]);

  const setTab = useCallback((next: Tab) => {
    pickedTab.current = true;
    setTabKnown(true);
    showTab(next);
    if (landingTab && landingTab !== next) replaceRoute?.(workspaceLandingPath(id));
  }, [id, landingTab, replaceRoute]);

  const applySnapshot = useCallback((next: WorkspaceSource) => {
    setSnapshot((previous) => {
      if (previous && previous.revision.generation > next.revision.generation) return previous;
      if (!previous || next.changes.length) return next;
      const changes = previous.revision.generation === next.revision.generation
        ? previous.changes : changedFiles(previous.files, next.files);
      return { ...next, changes };
    });
  }, []);

  const initialRead = useRef<Promise<void> | undefined>(undefined);
  const readGeneration = useRef<number | undefined>(undefined);
  const readSource = useCallback(async (signal: AbortSignal, opening = false) => {
    try {
      const workspace = opening
        ? await openingSources.load({ entry: openingSources.entry({ key: [id] }, { staleTime: 0 }),
          fetch: () => invoke('workspace.read_source', { id }), staleTime: 0 })
        : await invoke('workspace.read_source', { id }, signal);
      if (signal.aborted) return;
      readGeneration.current = workspace.revision.generation;
      applySnapshot(workspace);
      readSucceeded();
      if (!readOnce.current && !pickedTab.current && Object.keys(workspace.files).length) showTab('Preview');
      readOnce.current = true;
      setTabKnown(true);
    } catch (failure) {
      if (signal.aborted) return;
      setTabKnown(true);
      readFailed((failure as Error).message);
    }
  }, [applySnapshot, id, invoke, readSucceeded, readFailed]);

  useEffect(() => {
    const controller = new AbortController();
    // Let React finish setting up effects before the shared opening read starts.
    initialRead.current = Promise.resolve().then(() => {
      if (!controller.signal.aborted) return readSource(controller.signal, attempt === 0);
    });
    return () => controller.abort();
  }, [readSource, attempt]);

  useEffect(() => {
    if (!sourceChange) return;
    const controller = new AbortController();
    const { signal } = controller;
    // A preview handshake or render fallback does not invalidate source. Compare the
    // watcher's capture with our in-flight read before acquiring the project lock again.
    void initialRead.current?.then(() => {
      if (signal.aborted || (sourceChange.generation !== undefined && sourceChange.generation === readGeneration.current)) return;
      return readSource(signal);
    });
    return () => controller.abort();
  }, [readSource, sourceChange]);

  useEffect(() => {
    if (tab !== 'Diff') return;
    const controller = new AbortController();
    void invoke('workspace.turns', { id }, controller.signal).then(history => {
      if (controller.signal.aborted) return;
      setTurns(history);
      readSucceeded();
    }).catch((failure: Error) => { if (!controller.signal.aborted) readFailed(failure.message); });
    return () => controller.abort();
  }, [tab, id, invoke, previewRevision, attempt, readSucceeded, readFailed]);

  async function undoTurn(turnId: string, confirmationToken?: string) {
    if (undoing) return;
    setUndoing(true);
    setError('');
    setTurnStatus('');
    setUndoOffer(undefined);
    try {
      const { workspace, conflicts, needsDelete, confirmationRequired, confirmationToken: token, warning } =
        await invoke('workspace.undo_turn', { id, turnId, confirmationToken });
      if (confirmationRequired && token) {
        setUndoOffer({ turnId, paths: confirmationRequired, token });
        return;
      }
      if (conflicts.length) {
        setError('Nothing was undone. These files changed outside that AI turn: ' + conflicts.join(', '));
        return;
      }
      if (workspace) applySnapshot(workspace);
      setTurns(previous => previous.map(turn => turn.turnId === turnId ? { ...turn, undone: true } : turn));
      const done = needsDelete.length ? 'Files created by this turn were kept: ' + needsDelete.join(', ') : 'Turn undone.';
      setTurnStatus(warning ? done + ' ' + warning : done);
    } catch (failure) {
      setError((failure as Error).message);
    } finally { setUndoing(false); }
  }

  async function cancelUndo() {
    if (!undoOffer || undoing) return;
    setUndoing(true);
    setError('');
    try {
      await invoke('workspace.undo_turn', { id, turnId: undoOffer.turnId, confirmationToken: undoOffer.token, decision: 'cancel' });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not cancel Undo.');
    } finally {
      setUndoOffer(undefined);
      setUndoing(false);
    }
  }

  const onReply = useCallback(({ workspace }: AgentReply) => {
    if (!workspace) return;
    applySnapshot(workspace);
    if (workspace.changes.length) {
      setBuildStatus(`Updated ${workspace.changes.length} file(s).`);
    }
  }, [applySnapshot]);

  function select(nextPath: string) {
    if (draft && draft.content !== snapshot?.files[path]) {
      setError('Save or discard your edit before switching files.');
      return;
    }
    setDraft(null);
    setPath(nextPath);
    if (landingFile && landingFile !== nextPath) replaceRoute?.(workspaceLandingPath(id, 'Code'));
    setError('');
  }

  function setDraft(content: string | null) {
    const revision = snapshot?.revision;
    editDrafts(current => {
      if (content === null && !current.has(path) || content !== null && !revision) return current;
      const next = new Map(current);
      if (content === null) next.delete(path);
      else if (revision) next.set(path, { content, revision: current.get(path)?.revision ?? revision });
      return next;
    });
  }

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError('');
    try {
      const workspace = await invoke('workspace.save_file', { id, path, content: draft.content, revision: draft.revision });
      applySnapshot(workspace);
      setDraft(null);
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

  const hasChecks = Object.hasOwn(files, 'jenzi-check.mjs');
  const checkStatus = checkResult?.id === id && checkResult.revision === snapshot?.revision.revisionId ? checkResult : undefined;
  async function checkCode() {
    if (!snapshot || busy || saving || drafts.size) return;
    const revision = snapshot.revision;
    setBusy(true);
    setError('');
    setBuildStatus('');
    setCheckResult({ id, revision: revision.revisionId, ok: true, output: hasChecks ? 'Checking code…' : 'Adding code checks…' });
    try {
      if (hasChecks) {
        const checked = await invoke('workspace.check_code', { id, revision });
        setCheckResult({ ...checked, id });
      } else {
        const updated = await invoke('workspace.add_code_checks', { id, revision });
        applySnapshot(updated);
        setCheckResult({ id, revision: updated.revision.revisionId, ok: true, output: 'Code checks added.' });
      }
    } catch (failure) {
      setCheckResult({ id, revision: revision.revisionId, ok: false, output: (failure as Error).message });
    } finally { setBusy(false); }
  }

  async function runPreviewAction(tool: 'workspace.build' | 'workspace.refresh_preview') {
    if (busy || !snapshot) return;
    const { revisionId } = snapshot.revision;
    setBusy(true);
    setTab('Preview');
    setBuildStatus(tool === 'workspace.build' ? 'Building…' : 'Refreshing…');
    setCheckResult(undefined);
    setError('');
    setBuildError(undefined);
    try {
      const { artifact } = await invoke(tool, { id });
      // Tell the owner what the agent is told: Mobile code is not compiled here, and Both compiles only its web part.
      const kind = appKind(appFaces(snapshot.platform, snapshot.files));
      setBuildStatus(artifact && kind === 'web' ? (tool === 'workspace.build' ? 'Build complete.' : 'Preview refreshed.')
        : buildCheck(kind, Object.keys(snapshot.files).length).checked);
    } catch (failure) {
      setBuildStatus('');
      setBuildError({ message: (failure as Error).message, revisionId });
    } finally {
      setBusy(false);
    }
  }

  async function runTests(token?: string, cancel?: true) {
    if (busy || !snapshot || (!cancel && (drafts.size || saving || undoing))) return;
    setTestReview(undefined);
    setBusy(true);
    setError('');
    if (!cancel) setCheckResult(undefined);
    setBuildStatus(cancel ? '' : token ? 'Running tests…' : 'Finding tests…');
    try {
      const result = await tests.request({ id, token, cancel });
      setBuildStatus('');
      if (result.status === 'approval') setTestReview(result);
      else if (result.status === 'passed' || result.status === 'empty') setBuildStatus(result.message);
      else if (result.status !== 'cancelled') setError(result.message);
    } catch (failure) {
      setBuildStatus('');
      setError((failure as Error).message);
    } finally { setBusy(false); }
  }

  const currentBuildError = buildError?.revisionId === snapshot?.revision.revisionId ? buildError?.message : undefined;
  const faces = snapshot && appFaces(snapshot.platform, files);
  const canGrow = snapshot && (snapshot.platform === 'react' || snapshot.platform === 'expo')
    && sourceLayout(Object.keys(files)) === 'faces' && Object.hasOwn(files, faces?.web ? 'web/index.html' : 'mobile/index.js');
  const missingFace = canGrow && faces && faces.web !== faces.mobile ? (faces.web ? 'mobile' as const : 'web' as const) : undefined;
  async function changeFace(face: 'web' | 'mobile' | 'undo') {
    if (!snapshot) return;
    const updated = face === 'undo'
      ? await invoke('apps.remove_added_face', { id, revision: snapshot.revision })
      : await invoke('apps.add_face', { id, face });
    applySnapshot(updated);
    if (selectedPath && !Object.hasOwn(updated.files, selectedPath) && !Object.hasOwn(updated.assets ?? {}, selectedPath)) setPath(undefined);
  }
  const faceControls = { faces: faces ?? undefined, missingFace, changeFace, canUndo: !!snapshot?.canRemoveAddedFace,
    disabled: saving || busy || undoing || drafts.size > 0 };
  // Until the first read lands there is no snapshot, and an empty file list would be a claim, not a fact.
  const loading = snapshot === null && !error;
  const shownError = error || currentBuildError || '';
  const canRetry = !!shownError && (shownError === readError || isConnectionFailure(shownError));
  return { snapshot, loading, landing, faceControls, tab, setTab, path, select, treeKey, lines: landingFile === path ? query.get('lines') : null,
    checkCode, checkStatus, hasChecks,
    draft: draft?.content ?? null, setDraft, saving, save, error: shownError, retry: canRetry ? retry : undefined,
    buildStatus, runPreviewAction, loadStarter, busy, phonePrompted, onReply, turns, undoTurn, undoing, turnStatus,
    undoOffer, cancelUndo, testReview, testWarning: tests.warning, runTests };
}

/** Which workspace dialog is open: the source download, or the full code-check output. */
export function useWorkspaceDialog() {
  const [dialog, setDialog] = useState<'download' | 'output'>();
  return { dialog, open: setDialog, close: () => setDialog(undefined) };
}

export function useUndoDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return dialog;
}

export type AgentWorkspaceUpdate = { reply?: Parameters<ReturnType<typeof useWorkspace>['onReply']>[0] };

export function useAgentWorkspaceUpdate({ agentUpdate, onReply }: {
  agentUpdate: AgentWorkspaceUpdate | undefined; onReply: ReturnType<typeof useWorkspace>['onReply'];
}) {
  const appliedUpdate = useRef(agentUpdate);
  useEffect(() => {
    if (!agentUpdate || appliedUpdate.current === agentUpdate) return;
    appliedUpdate.current = agentUpdate;
    if (agentUpdate.reply) onReply(agentUpdate.reply);
  }, [agentUpdate, onReply]);
}
