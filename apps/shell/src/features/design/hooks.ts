import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePageDetails } from '../../app/page-context';
import { captureScreen, measureScreen } from './capture';
import { invoke } from '../../shared/api';
import { designPath, maxReferenceBytes, referencePath, type DesignBoard, type DesignOperations, type Frame, type Screen } from '../../shared/design';

const message = (error: unknown) => error instanceof Error ? error.message : 'The Design action failed.';

export function useDesign({ id, route, boardId, screenId, navigate, replaceRoute, openDraft }: {
  id?: string; route: string; boardId?: string; screenId?: string; navigate: (path: string) => void;
  replaceRoute: (path: string) => void; openDraft: (id: string, text: string) => void;
}) {
  const [data, setData] = useState<{ id: string; list: DesignBoardSummary[]; board?: DesignBoard }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef<DesignBoard | undefined>(undefined);
  const [selection, select] = useState('');
  const list = data?.id === id ? data?.list ?? [] : [];
  const board = data?.id === id && data?.board?.id === boardId ? data?.board : undefined;
  const screen = board?.screens.find(item => item.id === (screenId ?? selection)) ?? board?.screens[0];
  usePageDetails(route, { appId: id, boardId: board?.id, screenId: screen?.id,
    selection: screen ? { type: 'screen', id: screen.id } : board ? { type: 'board', id: board.id } : undefined });

  function setSelection(next: string) {
    select(next);
    if (id && boardId && screenId && next !== screenId) replaceRoute(designPath(id, boardId, next || undefined));
  }

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!id) return;
    const nextList = await invoke('design.board.list', { id }, signal);
    const summary = nextList.find(item => item.id === boardId);
    setData(current => signal?.aborted ? current : { id, list: nextList, board: current?.id === id ? current.board : undefined });
    // Functional set below also keeps a slow request from replacing a newer revision.
    if (!summary || !boardId || loaded.current?.id === boardId && loaded.current.revision >= summary.revision) return;
    const next = await invoke('design.board.open', { id, boardId }, signal);
    if (signal?.aborted) return;
    if (loaded.current?.id !== boardId || loaded.current.revision < next.revision) loaded.current = next;
    setData(current => signal?.aborted || current?.id !== id || (current.board?.id === boardId && current.board.revision >= next.revision)
      ? current : { ...current, board: next });
  }, [id, boardId]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await refresh(controller.signal); }
      catch (error) { if (!controller.signal.aborted) setError(message(error)); }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    };
    setError('');
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh]);

  async function perform(action: () => Promise<unknown>) {
    setError('');
    setNotice('');
    setBusy(true);
    try { await action(); await refresh(); }
    catch (error) { setError(message(error)); await refresh().catch(() => {}); }
    finally { setBusy(false); }
  }

  function createBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id) return;
    const form = event.currentTarget;
    const title = String(new FormData(form).get('title') ?? '');
    void perform(async () => {
      const next = await invoke('design.board.create', { id, title });
      form.reset();
      navigate(designPath(id, next.id));
    });
  }

  function addSampleBoard() {
    if (!id || busy) return;
    void perform(async () => {
      const next = await invoke('design.board.add_sample', { id });
      navigate(next.route);
    });
  }

  function saveScreen(event: FormEvent<HTMLFormElement>, previous?: Screen) {
    event.preventDefault();
    if (!id || !board) return;
    const fields = new FormData(event.currentTarget);
    const values = { title: String(fields.get('title')), html: String(fields.get('html')),
      frame: fields.get('frame') as Frame, x: Number(fields.get('x')), y: Number(fields.get('y')) };
    void perform(async () => {
      const next = previous
        ? await invoke('design.screen.update', { id, boardId: board.id, screenId: previous.id, revision: previous.revision, ...values })
        : await invoke('design.screen.add', { id, boardId: board.id, ...values });
      setSelection(next.id);
    });
  }

  function editScreen(action: 'design.screen.duplicate' | 'design.screen.remove') {
    if (!id || !board || !screen) return;
    void perform(async () => {
      const next = await invoke(action, { id, boardId: board.id, screenId: screen.id, revision: screen.revision });
      setSelection(action === 'design.screen.duplicate' ? next.id : '');
    });
  }

  function upload(file: File | undefined) {
    if (!id || !boardId || !file || busy) return;
    void perform(async () => {
      if (file.size > maxReferenceBytes) throw new Error('Images can be at most 8 MB.');
      const response = await fetch(referencePath(id, boardId, undefined, file.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      });
      if (!response.ok) throw new Error((await response.json()).error);
    });
  }

  function buildInApp(screen: Screen) {
    if (!id || !board || busy) return;
    void perform(async () => {
      await invoke('design.screen.read', { id, boardId: board.id, screenId: screen.id, prepareCapture: true });
      openDraft(id, 'Build the Design screen ' + JSON.stringify(screen.title) + ' (screen ID ' + screen.id +
        ') from ' + JSON.stringify(board.title) + ' (board ID ' + board.id + ') into this app. ' +
        'Read the screen with design.screen.read. Build it with editable, platform-native components. ' +
        'Do not mount it in existing navigation unless I ask.');
    });
  }

  function undoTurn(turnId: string) {
    if (!id || !boardId) return;
    void perform(async () => {
      const { conflicts } = await invoke('design.undo_turn', { id, boardId, turnId });
      if (conflicts.length) throw new Error('Some of these screens were edited outside that AI turn. Nothing was undone.');
      setNotice('Turn undone.');
    });
  }

  useBoardRenderer(id, board?.id, board?.screens);

  function addMark(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id || !board) return;
    const fields = new FormData(event.currentTarget);
    void perform(() => invoke('design.sketch.add', { id, boardId: board.id,
      kind: fields.get('kind') as 'note' | 'arrow' | 'box', text: String(fields.get('text')),
      x: Number(fields.get('x')), y: Number(fields.get('y')) }));
  }

  return { board, list, error, notice, busy, screen, setSelection, createBoard, addSampleBoard, saveScreen, editScreen, addMark, upload, undoTurn, buildInApp };
}
type DesignBoardSummary = DesignOperations['design.board.list']['output'][number];

function useBoardRenderer(id: string | undefined, boardId: string | undefined, screens: Screen[] | undefined) {
  const measured = useRef(new Map<string, { revision: number; html: string; frame: Frame }>());
  useEffect(() => {
    measured.current.clear();
  }, [id, boardId]);

  useEffect(() => {
    if (!id || !boardId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const viewId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    let rendering = false;
    const poll = async () => {
      try {
        const work = await invoke('design.capture.poll', { id, boardId, viewId, busy: rendering }, signal);
        if (work && !rendering) {
          rendering = true;
          const url = '/api/design/capture?' + new URLSearchParams({ request: work.requestId, view: viewId });
          const complete = (body: unknown) => fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
          });
          void captureScreen(work.screen, signal).then(async result => {
            if (!(await complete(result)).ok) await complete({ failed: true });
          }).catch(() => signal.aborted ? undefined : complete({ failed: true }).catch(() => {}))
            .finally(() => { rendering = false; });
        }
      } catch { /* The next heartbeat reconnects if this board is still open. */ }
      if (!signal.aborted) timer = setTimeout(poll, 350);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, boardId]);

  useEffect(() => {
    if (!id || !boardId || !screens?.length) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      const ids = new Set(screens.map(screen => screen.id));
      for (const key of measured.current.keys()) if (!ids.has(key)) measured.current.delete(key);
      for (const screen of screens) {
        if (signal.aborted) return;
        const previous = measured.current.get(screen.id);
        if (previous?.revision === screen.revision || previous?.html === screen.html && previous.frame === screen.frame) continue;
        const contentHeight = await measureScreen(screen, signal);
        if (screen.contentHeight !== contentHeight) {
          await invoke('design.screen.measure', { id, boardId, screenId: screen.id, revision: screen.revision, contentHeight }, signal);
        }
        if (!signal.aborted) measured.current.set(screen.id, screen);
      }
    })().catch(() => {});
    return () => controller.abort();
  }, [id, boardId, screens]);
}
