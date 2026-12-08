import { CaptureUpdateAction, FONT_FAMILY, convertToExcalidrawElements, type Excalidraw } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@jini-ai/canvas/sketch-editor';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent, type MouseEvent, type ToggleEvent } from 'react';
import { captureScreen, measureScreen } from './capture';
import type { DesignHost } from './ports';
import { frames, maxReferenceBytes, referenceSize, type BoardSummary, type DesignBoard, type Frame, type Screen } from '../contract';

const message = (error: unknown) => error instanceof Error ? error.message : 'The Design action failed.';

export function useDesign({ id, route, boardId, screenId, navigate, replaceRoute, openDraft, host }: {
  host: DesignHost; id?: string; route: string; boardId?: string; screenId?: string; navigate: (path: string) => void;
  replaceRoute: (path: string) => void; openDraft: (id: string, text: string) => void;
}) {
  const { tools: invoke, designPath, usePageDetails, transport } = host;
  const [data, setData] = useState<{ id: string; list: BoardSummary[]; board?: DesignBoard }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef<{ appId: string; board: DesignBoard }>(undefined);
  const activePoll = useRef<AbortSignal>(undefined);
  const [selection, select] = useState('');
  const appData = data?.id === id ? data : undefined;
  const list = appData?.list ?? [];
  const hasBoard = list.some(item => item.id === boardId);
  const board = hasBoard && appData?.board?.id === boardId ? appData?.board : undefined;
  const empty = appData !== undefined && !list.length;
  const missingBoard = !!boardId && appData !== undefined && !hasBoard;
  const opening = !!id && !board && !error && (!appData || (boardId ? hasBoard : !!list.length));
  const pendingScreenId = boardId ? undefined : screenId;
  const screen = board?.screens.find(item => item.id === (screenId ?? selection)) ?? board?.screens[0];
  usePageDetails(route, { appId: id, boardId: board?.id, screenId: screen?.id,
    selection: screen ? { type: 'screen', id: screen.id } : board ? { type: 'board', id: board.id } : undefined });

  function setSelection(next: string) {
    select(next);
    if (id && boardId && screenId && next !== screenId) replaceRoute(designPath(id, boardId, next || undefined));
  }

  const refresh = useCallback(async (signal: AbortSignal, visit?: { entering: boolean }) => {
    if (!id || signal.aborted) return;
    const nextList = (await invoke('design.board.list', { id }, signal))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (signal.aborted) return;
    setData(current => signal.aborted ? current : { id, list: nextList, board: current?.id === id ? current.board : undefined });
    if (!boardId) {
      // Refreshes after actions do not navigate. The current route owns default selection.
      if (visit && nextList.length) {
        const { lastBoardId } = await invoke('design.view.read', { id }, signal);
        const next = nextList.find(item => item.id === lastBoardId) ?? nextList[0];
        if (!signal.aborted) replaceRoute(designPath(id, next.id, pendingScreenId));
      }
      return;
    }
    const summary = nextList.find(item => item.id === boardId);
    const previous = () => loaded.current?.appId === id && loaded.current.board.id === boardId ? loaded.current.board : undefined;
    // Functional set below also keeps a slow request from replacing a newer revision.
    if (!summary || (!visit?.entering && (previous()?.revision ?? 0) >= summary.revision)) return;
    const next = visit?.entering ? await invoke('design.view.open', { id, boardId }, signal)
      : await invoke('design.board.open', { id, boardId }, signal);
    if (signal.aborted) return;
    if (visit) visit.entering = false;
    if ((previous()?.revision ?? 0) < next.revision) loaded.current = { appId: id, board: next };
    setData(current => signal.aborted || current?.id !== id || (current.board?.id === boardId && current.board.revision >= next.revision)
      ? current : { ...current, board: next });
  }, [id, boardId, pendingScreenId, replaceRoute, designPath, invoke]);

  useEffect(() => {
    const controller = new AbortController();
    activePoll.current = controller.signal;
    const visit = { entering: true };
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await refresh(controller.signal, visit); }
      catch (error) { if (!controller.signal.aborted) setError(message(error)); }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    };
    setError('');
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh]);

  async function perform(action: () => Promise<unknown>) {
    const signal = activePoll.current;
    setError('');
    setNotice('');
    setBusy(true);
    try { await action(); if (signal) await refresh(signal); }
    catch (error) {
      if (!signal?.aborted) setError(message(error));
      if (signal) await refresh(signal).catch(() => {});
    }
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
      form.closest<HTMLElement>(':popover-open')?.hidePopover();
      navigate(designPath(id, next.id));
    });
  }

  function chooseBoard(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.currentTarget.closest<HTMLElement>(':popover-open')?.hidePopover();
    }
  }

  function focusBoardName(event: ToggleEvent<HTMLDivElement>) {
    if (event.newState === 'open') event.currentTarget.querySelector('input')?.focus({ preventScroll: true });
  }

  function removeBoard() {
    if (!id || !board || busy) return;
    void perform(async () => {
      await invoke('design.board.remove', { id, boardId: board.id });
      replaceRoute(designPath(id));
      setNotice('Board moved to Trash.');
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
      await transport.uploadReference(id, boardId, file);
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

  useBoardRenderer(id, board?.id, board?.screens, host);

  function addMark(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id || !board) return;
    const fields = new FormData(event.currentTarget);
    void perform(() => invoke('design.sketch.add', { id, boardId: board.id,
      kind: fields.get('kind') as 'note' | 'arrow' | 'box', text: String(fields.get('text')),
      x: Number(fields.get('x')), y: Number(fields.get('y')) }));
  }

  return { board, list, empty, missingBoard, opening, error, notice, busy, screen, setSelection, createBoard, chooseBoard, focusBoardName,
    addSampleBoard, removeBoard, saveScreen, editScreen, addMark, upload, undoTurn, buildInApp };
}

function useBoardRenderer(id: string | undefined, boardId: string | undefined, screens: Screen[] | undefined, { tools: invoke, transport }: DesignHost) {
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
          const complete = (body: unknown) => transport.completeCapture(work.requestId, viewId, body, signal);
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
  }, [id, boardId, invoke, transport]);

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
  }, [id, boardId, screens, invoke]);
}

export const boardHeaderHeight = 32;
export type BoardEngineProps = ComponentProps<typeof Excalidraw>;
type ElementInput = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];

export function useBoardEngine({ board, props }: { board: DesignBoard | undefined; props: BoardEngineProps }) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [initialFit, setInitialFit] = useState(false);
  const cardLayer = useRef<HTMLDivElement>(null);
  const cards = useMemo(() => [
    ...(board?.screens ?? []).map(screen => ({
      screen, id: screen.id, x: screen.x, y: screen.y,
      width: frames[screen.frame].width, height: screen.contentHeight,
    })),
    ...(board?.assets ?? []).map(asset => ({ asset, id: asset.id, x: asset.x, y: asset.y, ...referenceSize(asset) })),
  ], [board]);
  const elements = useMemo(() => {
    // Linkless bounds keep fit and scrolling aware of cards drawn in the DOM layer.
    const source: ElementInput[] = cards.map(({ id, x, y, width, height }) => ({
      type: 'rectangle', id, x, y, width, height: height + boardHeaderHeight, strokeColor: 'transparent',
    }));
    for (const { id, kind, text, x, y, appearance } of board?.sketch ?? []) {
      if (kind === 'note') source.push({ type: 'text', id, x, y, text: text || 'Note',
        ...(appearance === 'section-heading' ? { fontFamily: FONT_FAMILY.Helvetica, fontSize: 34 } : { fontSize: 26 }) });
      if (kind === 'arrow') source.push({ type: 'arrow', id, x, y, points: [[0, 0], [140, 60]], endArrowhead: 'arrow' });
      if (kind === 'box') source.push({ type: 'rectangle', id, x, y, width: 160, height: 100 });
    }
    return convertToExcalidrawElements(source, { regenerateIds: false });
  }, [board, cards]);
  const handleApi = useCallback((value: ExcalidrawImperativeAPI) => {
    setApi(value);
    props.excalidrawAPI?.(value);
  }, [props.excalidrawAPI]);
  const positionCards = useCallback<NonNullable<BoardEngineProps['onScrollChange']>>((scrollX, scrollY, zoom) => {
    // Match the scene-to-viewport transform without rerendering the previews on pan or zoom.
    if (cardLayer.current) {
      const scale = zoom.value;
      cardLayer.current.style.transform = `translate(${scrollX * scale}px, ${scrollY * scale}px) scale(${scale})`;
    }
    props.onScrollChange?.(scrollX, scrollY, zoom);
  }, [props.onScrollChange]);
  useEffect(() => {
    if (!api) return;
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    if (!initialFit && elements.length) {
      const frame = requestAnimationFrame(() => {
        api.scrollToContent(elements, { fitToContent: true });
        setInitialFit(true);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [api, elements, initialFit]);
  const fit = () => api?.scrollToContent(elements, { fitToContent: true });
  return { cards, cardLayer, handleApi, positionCards, fit };
}
