// jini-first: glue — export a saved Design screen with Jini capture and browser download.
import { FONT_FAMILY, convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw';
import type { CanvasSnapshot } from '@jini-ai/canvas';
import { createBrowserCapture, type BrowserCaptureResult } from '@jini-ai/canvas/adapters/browser-capture';
import { createExcalidrawBoardScene } from '@jini-ai/canvas/adapters/excalidraw';
import { projectBoard, type BoardSceneController, type BoardSceneElement, type BoardScenePort, type BoardStorePort } from '@jini-ai/canvas/board';
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ToggleEvent } from 'react';
import { triggerBrowserDownload } from '@jini-ai/ui';
import { useBoardRenderer } from './board-renderer.hooks';
import { screenDocument } from './ScreenFrame';
import type { DesignHost } from './ports';
import { frames, maxReferenceBytes, referenceSize, type BoardSummary, type DesignBoard, type DrawingElement, type Frame, type Screen,
  type SketchMark } from '../contract';

const message = (error: unknown) => error instanceof Error ? error.message : 'The Design action failed.';

export function pictureFilename(title: string) {
  const name = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '').trim().replace(/\.png$/i, '').replace(/[. ]+$/, '');
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name);
  return (reserved ? '_' + name : name || 'screen') + '.png';
}

export function pictureScale(width: number, height: number) {
  return Math.max(width, height) * 2 <= 8192 && width * height * 4 <= 16_000_000 ? 2 : 1;
}

export function downloadScreenPicture(title: string, { geometry, bytes, mime }: BrowserCaptureResult) {
  if (geometry.truncated) return 'This screen is too large to save in full. No picture was saved.';
  triggerBrowserDownload({ filename: pictureFilename(title), blob: new Blob([new Uint8Array(bytes)], { type: mime }) });
  return 'Picture download started.';
}

/** The key of a design form. It moves with the server's revision only while the person has typed
 * nothing, so a change made elsewhere never replaces a draft. `stale` says one is being held back. */
export function useDraftForm(id: string, revision: number) {
  const [held, setHeld] = useState({ id, revision, dirty: false });
  if (held.id !== id || (!held.dirty && held.revision !== revision)) setHeld({ id, revision, dirty: false });
  return { key: held.id + ':' + held.revision, stale: held.id === id && held.revision !== revision,
    touch: () => setHeld(current => current.dirty ? current : { ...current, dirty: true }),
    saved: () => setHeld(current => ({ ...current, dirty: false })) };
}

export function useDesign({ id, route, boardId, screenId, navigate, replaceRoute, openDraft, host }: {
  host: DesignHost; id?: string; route: string; boardId?: string; screenId?: string; navigate: (path: string) => void;
  replaceRoute: (path: string) => void; openDraft: (id: string, text: string) => void;
}) {
  const { tools: invoke, designPath, usePageDetails, transport } = host;
  const [data, setData] = useState<{ id: string; list: BoardSummary[]; board?: DesignBoard }>();
  const [error, setError] = useState('');
  // A failed background read has its own message: it must not replace why an action failed.
  const [readError, setReadError] = useState('');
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
  const opening = !!id && !board && !error && !readError && (!appData || hasBoard);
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
      // Only the first successful load may select a default, even if the list was empty.
      const entering = visit?.entering;
      if (visit) visit.entering = false;
      if (entering && nextList.length) {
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
      try {
        await refresh(controller.signal, visit);
        if (!controller.signal.aborted) setReadError('');
      }
      catch (error) { if (!controller.signal.aborted) setReadError(message(error)); }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    };
    setError('');
    setReadError('');
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh]);

  async function retryRead() {
    const signal = activePoll.current;
    if (!signal) return;
    try { await refresh(signal); if (!signal.aborted) setReadError(''); }
    catch (error) { if (!signal.aborted) setReadError(message(error)); }
  }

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

  function saveScreen(event: FormEvent<HTMLFormElement>, previous?: Screen, saved?: () => void) {
    event.preventDefault();
    if (!id || !board) return;
    const fields = new FormData(event.currentTarget);
    const values = { title: String(fields.get('title')), html: String(fields.get('html')),
      frame: fields.get('frame') as Frame, x: Number(fields.get('x')), y: Number(fields.get('y')) };
    void perform(async () => {
      const next = previous
        ? await invoke('design.screen.update', { id, boardId: board.id, screenId: previous.id, revision: previous.revision, ...values })
        : await invoke('design.screen.add', { id, boardId: board.id, ...values });
      saved?.();
      setSelection(next.id);
    });
  }

  function savePicture() {
    const signal = activePoll.current;
    if (!screen || !board || !signal || busy) return;
    void perform(async () => {
      const { width, height } = frames[screen.frame];
      const source = {
        html: screenDocument(screen.html), viewport: { width, height },
        assertCurrent: () => !signal.aborted && loaded.current?.board.id === board.id &&
          loaded.current.board.screens.some(item => item.id === screen.id && item.revision === screen.revision),
      };
      const capture = createBrowserCapture({ document });
      const scale = pictureScale(width, Math.max(height, screen.contentHeight));
      let result = await capture({ source, fullPage: true, scale }, { signal });
      // The board caps contentHeight, so the full document may need more room.
      if (scale === 2 && result.geometry.truncated) result = await capture({ source, fullPage: true, scale: 1 }, { signal });
      setNotice(downloadScreenPicture(screen.title, result));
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

  const reload = useCallback(() => {
    const signal = activePoll.current;
    if (signal) void refresh(signal).catch(() => {});
  }, [refresh]);
  const canvas: DesignCanvasHost | undefined = id ? { appId: id, invoke, reload, select: setSelection, upload, warn: setNotice } : undefined;

  return { board, list, empty, missingBoard, opening, error, notice, busy, screen, setSelection, createBoard, focusBoardName,
    addSampleBoard, removeBoard, readError, retryRead, saveScreen, savePicture, editScreen, addMark, upload, undoTurn, buildInApp, canvas };
}

export const boardHeaderHeight = 32;

/** What the board editor needs from the Design page. */
export type DesignCanvasHost = {
  appId: string; invoke: DesignHost['tools']; reload: () => void; select: (screenId: string) => void;
  upload: (file: File | undefined) => void; warn: (text: string) => void;
};

type MarkInput = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];
function markElement(mark: SketchMark): DrawingElement {
  const { id, kind, text, x, y, appearance } = mark;
  const source: MarkInput = kind === 'note'
    ? { type: 'text', id, x, y, text: text || 'Note', ...(appearance === 'section-heading' ? { fontFamily: FONT_FAMILY.Helvetica, fontSize: 34 } : { fontSize: 26 }) }
    : kind === 'arrow' ? { type: 'arrow', id, x, y, points: [[0, 0], [140, 60]], endArrowhead: 'arrow' }
      : { type: 'rectangle', id, x, y, width: 160, height: 100 };
  // Restore once here so the editor's own restore on load does not count as an owner edit.
  return restoreElements(convertToExcalidrawElements([source], { regenerateIds: false }), null)[0] as unknown as DrawingElement;
}

type Cached = { json: string; element: DrawingElement };
/**
 * Jenzi board to Jini canvas snapshot. Screens and reference images are cards; sketch marks and the
 * owner's drawing are Excalidraw elements. Elements the editor just saved keep their object identity,
 * because the editor treats a new object as a remote change and saves it again.
 */
function canvasSnapshot(board: DesignBoard, sent: Map<string, Cached>, marks: Map<string, Cached>): CanvasSnapshot {
  const stored = board.drawing ?? [];
  const drawn = new Set(stored.map(row => row.id));
  const drawing = stored.map(row => {
    const hit = sent.get(row.id);
    return hit && hit.json === JSON.stringify(row) ? hit.element : row;
  });
  for (const mark of board.sketch) {
    if (drawn.has(mark.id)) continue;
    const json = JSON.stringify(mark);
    let hit = marks.get(mark.id);
    if (hit?.json !== json) marks.set(mark.id, hit = { json, element: markElement(mark) });
    drawing.push(hit.element);
  }
  const scale = (value: number | undefined) => value === undefined || value === 1 ? {} : { scale: value };
  return {
    id: board.id, revision: board.revision, hotspots: [], components: [], instances: [], tokens: [],
    screens: board.screens.map(screen => ({ id: screen.id, title: screen.title, html: screen.html,
      viewportWidth: frames[screen.frame].width, width: frames[screen.frame].width, height: screen.contentHeight + boardHeaderHeight,
      x: screen.x, y: screen.y, ...scale(screen.scale) })),
    items: board.assets.map(asset => {
      const size = referenceSize(asset);
      return { id: asset.id, kind: 'image' as const, assetRef: asset.id, width: size.width, height: size.height + boardHeaderHeight,
        x: asset.x, y: asset.y, ...scale(asset.scale) };
    }),
    drawing,
  };
}

// The editor's toolbar floats over the top of the canvas, so a board opens panned far enough that
// whatever sits at its origin starts below the toolbar, not under it.
const openingView = { scrollX: 16, scrollY: 72 };
const boardScene = createExcalidrawBoardScene({ initialAppState: openingView });

/** Wraps the Jini Excalidraw surface so the page can fit the board and read the editor's scene. */
function fitSurface(onScene: (scene: readonly BoardSceneElement[]) => void) {
  const live: { controller: BoardSceneController | null; scene: readonly BoardSceneElement[] } = { controller: null, scene: [] };
  let opening = true;
  const Base = boardScene.Surface;
  const Surface: BoardScenePort['Surface'] = props => {
    const { onConnect, onChange } = props;
    if (!live.scene.length) live.scene = props.initialScene;
    const connect = useCallback((controller: BoardSceneController | null) => {
      live.controller = controller;
      onConnect(controller);
    }, [onConnect]);
    return createElement(Base, { ...props, onConnect: connect, onChange: change => {
      live.scene = change.scene;
      // Jini fits new screens only. References can start left of the origin, so fit an image-only
      // board once after the editor loads its scene. Never reset the owner's pan or zoom on updates.
      if (opening && live.controller && change.scene.length) {
        opening = false;
        const { x, y, zoom } = change.viewport;
        if (x === openingView.scrollX && y === openingView.scrollY && zoom === 1 && props.initialScene.length && props.initialScene.every(row => row.kind === 'image')) {
          live.controller.fit({ scene: change.scene });
        }
      }
      onScene(change.scene);
      onChange(change);
    } });
  };
  return { live, scene: { Surface }, fit: () => live.controller?.fit({ scene: live.scene }) };
}

type Spot = Pick<BoardSceneElement, 'x' | 'y' | 'width'>;
function cardSpots(scene: readonly BoardSceneElement[]) {
  return new Map<string, Spot>(scene.flatMap(row => row.kind === 'drawing' ? [] : [[row.id, row]]));
}
const samePlace = (left: Spot, right: Spot) => left.x === right.x && left.y === right.y && left.width === right.width;
/** True when every card in the editor sits where the board has it. */
function inPlace(scene: readonly BoardSceneElement[], board: CanvasSnapshot) {
  const spots = cardSpots(projectBoard({ board }));
  return scene.every(row => row.kind === 'drawing' || (spots.has(row.id) && samePlace(spots.get(row.id)!, row)));
}

/**
 * The owner's edit, measured against the board the editor last showed in place. The Jini editor
 * calls any newer revision a conflict, even one that only measured a screen, so the page saves the
 * edit itself: cards the owner moved, and the drawing, whose element versions settle each element.
 */
function ownerEdit(scene: readonly BoardSceneElement[], shown: CanvasSnapshot, latest: CanvasSnapshot) {
  const before = cardSpots(projectBoard({ board: shown }));
  const natural = new Map([...latest.screens, ...latest.items].map(row => [row.id, row.width]));
  const items = scene.flatMap(row => {
    const prior = before.get(row.id);
    const width = natural.get(row.id);
    if (row.kind === 'drawing' || !prior || !width || samePlace(prior, row)) return [];
    return [{ id: row.id, x: row.x, y: row.y, ...(row.width === prior.width ? {} : { scale: row.width / width }) }];
  });
  const drawing = scene.flatMap(row => row.drawing && !row.drawing.isDeleted ? [row.drawing as DrawingElement] : []);
  return { items, drawing };
}

/** Connects one Design board to the Jini board editor: drag, resize, draw, zoom and save. */
export function useBoardCanvas(board: DesignBoard, canvas: DesignCanvasHost) {
  const host = useRef(canvas);
  host.current = canvas;
  const sent = useRef(new Map<string, Cached>());
  const marks = useRef(new Map<string, Cached>());
  const snapshot = useMemo(() => canvasSnapshot(board, sent.current, marks.current), [board]);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const listeners = useRef(new Set<(board: CanvasSnapshot) => void>());
  // The last board whose cards the editor showed where the board has them. Owner moves count from here.
  const shown = useRef(snapshot);
  const [surface] = useState(() => fitSurface(scene => {
    if (inPlace(scene, latest.current)) shown.current = latest.current;
  }));
  // The editor keeps its own copy and asks the store for newer revisions. A remount starts it from the latest one.
  const [mounted, remount] = useState(() => ({ epoch: 0, board: snapshot }));
  const restartAfter = useRef<number | undefined>(undefined);
  // A conflict save remounts the editor once its revision arrives.
  useEffect(() => {
    if (restartAfter.current !== undefined && snapshot.revision > restartAfter.current) {
      restartAfter.current = undefined;
      shown.current = snapshot;
      remount(current => ({ epoch: current.epoch + 1, board: snapshot }));
      return;
    }
    if (inPlace(surface.live.scene, snapshot)) shown.current = snapshot;
    for (const listener of listeners.current) listener(snapshot);
  }, [snapshot]);
  const [store] = useState<BoardStorePort>(() => ({
    read: async () => latest.current,
    subscribe: ({ onSnapshot }) => {
      listeners.current.add(onSnapshot);
      return () => { listeners.current.delete(onSnapshot); };
    },
    saveLayout: async ({ boardId, expectedRevision, items, drawing }) => {
      sent.current = new Map(drawing.map(element => [element.id, { json: JSON.stringify(element), element: element as DrawingElement }]));
      try {
        await host.current.invoke('design.board.layout', { id: host.current.appId, boardId, expectedRevision,
          items: items.map(({ id, x, y, scale }) => ({ id, x, y, ...(scale === undefined ? {} : { scale }) })),
          drawing: drawing as DrawingElement[] });
      } catch {
        return false;
      }
      host.current.reload();
      return true;
    },
  }));
  // One remount per board revision: a save the server keeps refusing must not remount in a loop.
  const failedAt = useRef<number | undefined>(undefined);
  const onSaveFailure = useCallback((failure: 'layout' | 'thumbnail' | 'read') => {
    if (failure !== 'layout') return;
    if (failedAt.current === latest.current.revision) {
      host.current.warn('Board changes could not be saved. Reload the page and try again.');
      return;
    }
    failedAt.current = latest.current.revision;
    const { items, drawing } = ownerEdit(surface.live.scene, shown.current, latest.current);
    void host.current.invoke('design.board.layout', { id: host.current.appId, boardId: latest.current.id,
      expectedRevision: shown.current.revision, items, drawing }).then(() => {
      // Remount once the saved revision arrives, so the new editor starts from the owner's edit.
      restartAfter.current = failedAt.current;
      host.current.reload();
    }, () => {
      host.current.warn('Board changes could not be saved. Reload the page and try again.');
      shown.current = latest.current;
      remount(current => ({ epoch: current.epoch + 1, board: latest.current }));
      host.current.reload();
    });
  }, [surface]);
  const onSelection = useCallback((ids: readonly string[]) => {
    if (ids.length === 1 && latest.current.screens.some(screen => screen.id === ids[0])) host.current.select(ids[0]);
  }, []);
  const placeImage = useCallback(({ file }: { file: File }) => host.current.upload(file), []);
  // Excalidraw hides its zoom buttons on narrow editors, and the Jini controller has no zoom.
  // Its own zoom shortcut (Cmd or Ctrl with + or -) zooms around the middle of the view.
  const frame = useRef<HTMLDivElement>(null);
  const zoom = useCallback((direction: 'in' | 'out') => {
    const [key, code] = direction === 'in' ? ['=', 'Equal'] : ['-', 'Minus'];
    frame.current?.querySelector('.excalidraw')?.dispatchEvent(new KeyboardEvent('keydown',
      { key, code, ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
  }, []);
  // Excalidraw maps the pointer with the editor's page offset, read again only when the scroll
  // container it chose at mount scrolls. The page can become scrollable later, and notices above the
  // board move it. Re-send the scroll so a click lands on the screen under the pointer.
  useEffect(() => {
    const remeasure = (targets: EventTarget[]) => targets.forEach(target => target.dispatchEvent(new Event('scroll')));
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target !== document && frame.current && event.target.contains(frame.current)) remeasure([document]);
    };
    const onEnter = () => {
      const ancestors: EventTarget[] = [document];
      for (let node = frame.current?.parentElement; node; node = node.parentElement) {
        if (/auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) ancestors.push(node);
      }
      remeasure(ancestors);
    };
    const element = frame.current;
    document.addEventListener('scroll', onScroll, true);
    element?.addEventListener('pointerenter', onEnter);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      element?.removeEventListener('pointerenter', onEnter);
    };
  }, []);
  return { key: mounted.epoch, initial: mounted.board, store, scene: surface.scene, fit: surface.fit, frame, zoom,
    onSaveFailure, onSelection, placeImage };
}
