import { randomUUID } from 'node:crypto';
import { frames, maxDrawingChars, maxDrawingElements, maxItemScale, minItemScale, referenceSize,
  type BoardPlacementInput, type DesignBoard, type DrawingElement, type Frame, type Screen, type SketchMark } from '../contract.ts';
import { designAssets } from './assets.ts';
import { createCaptures } from './captures.ts';
import { createPreviewShots, type PreviewTarget } from './preview-shots.ts';
import { createBoardStore, invalid, publicBoard, type DesignStorePorts, type ScreenChange } from './store.ts';

const board = { boardId: { type: 'string' } } as const;
const target = { ...board, screenId: { type: 'string' } } as const;
const version = { ...target, revision: { type: 'integer' } } as const;
const title = { title: { type: 'string' } } as const;
const position = { x: { type: 'number' }, y: { type: 'number' } } as const;
const fields = { ...title, ...position, frame: { type: 'string', enum: Object.keys(frames) },
  html: { type: 'string', description: 'Editable plain HTML and CSS in a style block. No scripts or remote resources.' } } as const;
const boardRequired = ['boardId'] as const;
const screenRequired = ['boardId', 'screenId'] as const;
const versionRequired = [...screenRequired, 'revision'] as const;
export const designCapabilities = {
  'design.board.list': { description: 'List Design boards for this workspace.', risk: 'read', properties: {} },
  'design.board.create': { description: 'Create an empty Design board for this workspace.', risk: 'write', properties: title, required: ['title'] },
  'design.board.add_sample': { description: 'Create a new Design board with twelve editable black-and-white mobile screens in three styles. Returns the board ID and route. Does not open or replace any board.', risk: 'write', properties: {} },
  'design.board.remove': { description: 'Move a Design board, including its screens, to Trash.', risk: 'write', properties: board, required: boardRequired, inputExample: { boardId: 'board-example' } },
  'design.board.open': { description: 'Read a Design board and return its contents and route without moving the window. Use apps.open to open the board or select a screen.', risk: 'read',
    properties: { ...board, navigate: { type: 'boolean', description: 'Legacy input, ignored.' } }, required: boardRequired, inputExample: { boardId: 'board-example' } },
  'design.screen.add': { description: 'Add an editable HTML screen at canvas coordinates. Frames are phone, tablet or desktop.', risk: 'write', properties: { ...board, ...fields }, required: ['boardId', 'title', 'frame', 'html'], inputExample: { boardId: 'board-example', title: 'Example screen', frame: 'phone', html: '<main>Example</main>' } },
  'design.screen.update': { description: 'Patch a screen using its current revision. Only supplied fields change.', risk: 'write', properties: { ...version, ...fields }, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1, title: 'Updated screen' } },
  'design.screen.duplicate': { description: 'Duplicate a screen using its current revision.', risk: 'write', properties: version, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1 } },
  'design.screen.remove': { description: 'Remove a screen from this board without deleting its stored data.', risk: 'write', properties: version, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1 } },
  'design.screen.read': { description: 'Read the editable HTML, frame, position and current revision. Includes an image capture when Design is open or Build in app prepared one.', risk: 'read', properties: target, required: screenRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example' } },
  'design.image.read': { description: 'Read a board reference PNG or JPEG as image content. Find asset IDs in design.board.open.', risk: 'read', properties: { ...board, assetId: { type: 'string' } }, required: ['assetId'], inputExample: { boardId: 'board-example', assetId: 'asset-example' } },
  'design.image.add': { description: 'Put a picture on a Design board as a reference image, the same as the owner dropping it in. path is a file inside this app, a PNG or JPEG or a source module that exports a base64 image data URI, for example core/stillwave/assets/lunar.js. Never send image bytes or base64 in the tool call. Returns the image with its asset ID; position it with design.board.arrange.', risk: 'write',
    properties: { ...board, path: { type: 'string', description: 'File path inside this app.' }, name: { type: 'string', description: 'Optional label. Defaults to the file name.' } },
    required: ['boardId', 'path'], inputExample: { boardId: 'board-example', path: 'core/assets/hero.png' } },
  'design.preview.capture': { description: 'Save the current app to a Design board as a reference PNG. Jenzi opens Preview in the active app window. Use face web (default) or phone for the Expo web build at 390x844, never a native device. Optional screen targets an app-defined hash route with a matching data-jenzi-screen marker. No URLs. Retry after rebuilding if the app changed.', risk: 'write',
    properties: { ...board, name: { type: 'string', description: 'Optional label, for example the screen name.' },
      face: { type: 'string', enum: ['web', 'phone'] }, screen: { type: 'string', description: 'A screen or sheet id, for example player. Letters, digits, underscores and dashes only.' } },
    required: ['boardId'], inputExample: { boardId: 'board-example', name: 'Home screen' } },
  'design.screen.capture': { description: 'Capture a screen’s current revision as PNG tiles while its Design board is open. It returns the size and revision.', risk: 'read', properties: target, required: ['screenId'], inputExample: { screenId: 'screen-example' } },
  'design.undo_turn': { description: 'Undo one recent AI turn on a Design board. Edits from outside that turn on any affected screen report conflicts without changing anything.', risk: 'write', properties: { ...board, turnId: { type: 'string' } }, required: ['boardId', 'turnId'], inputExample: { boardId: 'board-example', turnId: 'turn-example' } },
  'design.sketch.add': { description: 'Add a note, arrow or box to a Design board.', risk: 'write', properties: { ...board, ...position, kind: { type: 'string', enum: ['note', 'arrow', 'box'] }, text: { type: 'string' } }, required: ['boardId', 'kind', 'x', 'y'], inputExample: { boardId: 'board-example', kind: 'note', x: 0, y: 0 } },
  'design.board.arrange': { description: 'Move or resize screens, reference images and sketch marks on a Design board, the same as the owner dragging them. x and y are canvas pixels for the top-left corner. scale resizes a screen or image on the board only (1 is natural size, 0.2 to 4); leave it out to keep the size.', risk: 'write',
    properties: { ...board, items: { type: 'array', maxItems: 100, items: { type: 'object', properties: { id: { type: 'string' }, ...position, scale: { type: 'number' } }, required: ['id', 'x', 'y'] } } },
    required: ['boardId', 'items'], inputExample: { boardId: 'board-example', items: [{ id: 'screen-example', x: 480, y: 0 }] as { id: string; x: number; y: number }[] } },
} as const;

function text(value: unknown, max: number, field: string) {
  if (typeof value !== 'string' || value.length > max) invalid('Invalid ' + field + '.');
  return value;
}
function name(value: unknown) {
  const result = text(value, 100, 'title').trim();
  if (!result) invalid('Enter a title.');
  return result;
}
function coordinate(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 100_000) invalid('Invalid canvas position.');
  return value;
}
function placements(value: unknown, allowEmpty: boolean): BoardPlacementInput[] {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) || value.length > 100) invalid('Send from 1 to 100 items to arrange.');
  return value.map(item => {
    if (!item || typeof item !== 'object') invalid('Invalid board item.');
    const { id, x, y, scale, width, height } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 100) invalid('Invalid board item.');
    const size = (value: unknown) => {
      if (value === undefined) return undefined;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) invalid('Invalid board item size.');
      return value;
    };
    return { id, x: coordinate(x), y: coordinate(y), scale: size(scale), width: size(width), height: size(height) };
  });
}
type BoardLayout = Pick<DesignBoard, 'screens' | 'assets' | 'sketch' | 'drawing'>;
// The board editor owns this JSON. Validate its shape and size; leave the drawing details to the editor.
const drawingTypes = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'frame']);
function drawingElements(value: unknown): DrawingElement[] {
  if (!Array.isArray(value) || value.length > maxDrawingElements) invalid('The drawing has too many elements.');
  if (JSON.stringify(value).length > maxDrawingChars) invalid('The drawing is too large to save.');
  const ids = new Set<string>();
  // Pictures need files the board does not store. Reference images come in through upload and drop instead.
  return value.filter(element => drawingTypes.has((element as DrawingElement | null)?.type as string)).map(element => {
    const row = element as DrawingElement;
    if (typeof row.id !== 'string' || !row.id || row.id.length > 100 || ids.has(row.id)) invalid('Invalid drawing element.');
    if (!Number.isSafeInteger(row.version) || (row.isDeleted !== undefined && typeof row.isDeleted !== 'boolean')) invalid('Invalid drawing element.');
    coordinate(row.x);
    coordinate(row.y);
    ids.add(row.id);
    return row;
  });
}
// Screens keep their frame width, so only a proportional resize (scale) changes a card's size.
// A one-axis stretch from the editor snaps back to the card's proportions.
function nextScale(item: BoardPlacementInput, previous: number | undefined) {
  if (item.scale === undefined) return previous;
  const scale = Math.min(maxItemScale, Math.max(minItemScale, item.scale));
  return scale === 1 ? undefined : scale;
}
function withScale<T extends { scale?: number }>(row: T, scale: number | undefined): T {
  const { scale: _previous, ...rest } = row;
  return (scale === undefined ? rest : { ...rest, scale }) as T;
}
/** Applies moves and resizes in place. Returns the IDs that changed. */
function arrange(board: BoardLayout, items: BoardPlacementInput[], { strict }: { strict: boolean }) {
  const moved: string[] = [];
  for (const item of items) {
    const screenIndex = board.screens.findIndex(row => row.id === item.id);
    const assetIndex = board.assets.findIndex(row => row.id === item.id);
    const mark = board.sketch.find(row => row.id === item.id);
    if (screenIndex >= 0) {
      const screen = board.screens[screenIndex];
      const scale = nextScale(item, screen.scale);
      if (screen.x === item.x && screen.y === item.y && scale === screen.scale) continue;
      board.screens[screenIndex] = withScale({ ...screen, x: item.x, y: item.y, revision: screen.revision + 1 }, scale);
    } else if (assetIndex >= 0) {
      const asset = board.assets[assetIndex];
      const scale = nextScale(item, asset.scale);
      if (asset.x === item.x && asset.y === item.y && scale === asset.scale) continue;
      board.assets[assetIndex] = withScale({ ...asset, x: item.x, y: item.y }, scale);
    } else if (mark) {
      if (mark.x === item.x && mark.y === item.y) continue;
      const dx = item.x - mark.x;
      const dy = item.y - mark.y;
      Object.assign(mark, { x: item.x, y: item.y });
      // Keep the owner's edited copy in step. The higher version wins over the open editor's copy.
      const element = board.drawing?.find(row => row.id === item.id);
      if (element) Object.assign(element, { x: element.x + dx, y: element.y + dy, version: element.version + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() });
    } else if (strict) invalid('Design board item not found: ' + item.id);
    else continue;
    moved.push(item.id);
  }
  return moved;
}
/** Saves the editor's drawing. Sketch marks follow their drawn copy and go when it is erased. */
function saveDrawing(board: BoardLayout, incoming: DrawingElement[], { current }: { current: boolean }) {
  const cards = new Set([...board.screens, ...board.assets].map(row => row.id));
  const stored = new Map((board.drawing ?? []).map(row => [row.id, row]));
  const kept: DrawingElement[] = [];
  for (const next of incoming) {
    if (cards.has(next.id)) continue;
    const previous = stored.get(next.id);
    const element = previous && previous.version > next.version ? previous : next;
    if (!element.isDeleted) kept.push(element);
  }
  const drawn = new Map(kept.map(row => [row.id, row]));
  board.sketch = board.sketch.filter(mark => {
    const element = drawn.get(mark.id);
    // An editor that read an older revision has not seen marks added since. Keep those.
    if (!element) return !current && !stored.has(mark.id);
    mark.x = element.x;
    mark.y = element.y;
    const text = typeof element.originalText === 'string' ? element.originalText : element.text;
    if (mark.kind === 'note' && typeof text === 'string') mark.text = text.slice(0, 240);
    return true;
  });
  board.drawing = kept;
}
function drawingSummary(drawing: DrawingElement[]) {
  const text = drawing.filter(row => typeof row.text === 'string' && row.text.trim()).slice(0, 50)
    .map(row => ({ id: row.id, x: Math.round(row.x), y: Math.round(row.y), text: String(row.text).slice(0, 240) }));
  return { elements: drawing.length, text };
}
function frame(value: unknown): Frame {
  if (typeof value !== 'string' || !Object.hasOwn(frames, value)) invalid('Choose phone, tablet or desktop.');
  return value as Frame;
}
function patch(input: Record<string, unknown>, previous: Screen): Screen {
  const device = input.frame === undefined ? previous.frame : frame(input.frame);
  const html = input.html === undefined ? previous.html : text(input.html, 100_000, 'HTML');
  return { ...previous,
    title: input.title === undefined ? previous.title : name(input.title), frame: device, html,
    x: input.x === undefined ? previous.x : coordinate(input.x),
    y: input.y === undefined ? previous.y : coordinate(input.y),
    contentHeight: device !== previous.frame || html !== previous.html ? frames[device].height : previous.contentHeight,
    revision: previous.revision + 1,
  };
}

export type DesignTurn = {
  turnId: string;
  at: string;
  start: Map<string, Map<string, Screen>>;
  edits: Map<string, Map<string, ScreenChange>>;
};

function serialized(screen: Screen | null) {
  if (!screen) return null;
  const { contentHeight: _layout, ...source } = screen;
  return JSON.stringify(source);
}

type DesignPorts = DesignStorePorts & {
  loadSampleBoard: (signal: AbortSignal) => Promise<{ screens: Screen[]; sketch: SketchMark[] }>;
  sampleBoardTitle: string;
  designPath: (appId: string, boardId: string) => string;
  reverseChanges: (changes: readonly { path: string; before: Screen | null; after: Screen | null }[],
    screens: Readonly<Record<string, Screen>>, equals: (a: Screen | null, b: Screen | null) => boolean) =>
    { conflicts: string[]; patch: Record<string, Screen>; needsDelete: string[] };
};

export function createDesignTools(dataDir: string, ports: DesignPorts) {
  const { loadSampleBoard, sampleBoardTitle, designPath, reverseChanges, trashRecord } = ports;
  const store = createBoardStore(dataDir, ports);
  const { designId } = store;
  const assets = designAssets(store);
  const captures = createCaptures(store);
  const previewShots = createPreviewShots(store, (...args) => assets.add(...args));

  function pick(screens: Screen[], value: unknown) {
    const id = designId(value, 'screen');
    const screen = screens.find(screen => screen.id === id);
    if (!screen) invalid('Design screen not found.');
    return screen;
  }

  async function find(id: string, boardId: unknown, screenId: unknown) {
    const screenKey = designId(screenId, 'screen');
    for (const { id: key } of boardId === undefined ? await store.list(id) : [{ id: designId(boardId, 'board') }]) {
      const screen = (await store.read(id, key)).screens.find(row => row.id === screenKey);
      if (screen) return { boardId: key, screen };
    }
    return invalid('Design screen not found.');
  }
  function imageBlocks(tiles: string[]) {
    return tiles.map(data => ({ type: 'image' as const, mimeType: 'image/png', data }));
  }

  async function readForAgent(id: string, input: Record<string, unknown>, signal: AbortSignal) {
    const { boardId, screen } = await find(id, input.boardId, input.screenId);
    let capture = captures.cached(id, boardId, screen);
    if (!capture) capture = await captures.rasterize(id, boardId, screen, signal).catch(() => undefined);
    signal.throwIfAborted();
    const detail = { ...screen, contentHeight: capture?.contentHeight ?? screen.contentHeight };
    return {
      structuredContent: detail,
      content: [{ type: 'text', text: JSON.stringify(detail) + (capture ? '' : '\nNo capture is available. Open the board in Design to capture this revision.') },
        ...imageBlocks(capture?.tiles ?? [])],
    };
  }

  async function beginTurn(id: string): Promise<DesignTurn> {
    return { turnId: randomUUID(), at: new Date().toISOString(), edits: new Map(),
      start: new Map((await store.readAll(id)).map(board => [board.id, new Map(board.screens.map(screen => [screen.id, screen]))])) };
  }

  async function finishTurn(id: string, turn: DesignTurn, signal: AbortSignal) {
    for (const [boardId, edits] of turn.edits) {
      const changes = [...edits.values()].filter(change => change.interleaved || serialized(change.before) !== serialized(change.after));
      if (!changes.length) continue;
      await store.change(id, boardId, signal, board => {
        // A concurrent owner edit must not become part of the agent's turn.
        // Keep the tool's final version as the inverse precondition in that case.
        const current = new Map(board.screens.map(screen => [screen.id, screen]));
        const retained = new Set([...current.keys(), ...board.removed.map(screen => screen.id)]);
        const final = changes.filter(change => retained.has(change.screenId)).map(change => {
          const after = current.get(change.screenId) ?? null;
          return { ...change, after: serialized(after) === serialized(change.after) ? after : change.after };
        });
        if (!final.length) return;
        board.turns = [{ turnId: turn.turnId, at: turn.at, changes: final }, ...(board.turns ?? [])].slice(0, 10);
      }, { preserveUpdatedAt: true });
    }
  }

  async function changeScreens<T>(id: string, boardId: unknown, signal: AbortSignal, turn: DesignTurn | undefined,
    apply: (board: Parameters<Parameters<typeof store.change>[3]>[0]) => T) {
    const key = designId(boardId, 'board');
    let delta: ScreenChange[] = [];
    const result = await store.change(id, key, signal, board => {
      const before = new Map(board.screens.map(screen => [screen.id, screen]));
      const result = apply(board);
      if (turn) {
        const after = new Map(board.screens.map(screen => [screen.id, screen]));
        delta = [...new Set([...before.keys(), ...after.keys()])].flatMap(screenId => {
          const original = before.get(screenId) ?? null;
          const next = after.get(screenId) ?? null;
          return original === next ? [] : [{ screenId, before: original, after: next }];
        });
      }
      return result;
    });
    if (turn && delta.length) {
      const edits = turn.edits.get(key) ?? new Map<string, ScreenChange>();
      turn.edits.set(key, edits);
      for (const change of delta) {
        const previousEdit = edits.get(change.screenId);
        const start = turn.start.get(key)?.get(change.screenId) ?? null;
        // A new AI edit must not hide a different writer's intervening revision.
        // Measurements are excluded by serialized(), so layout alone is not a conflict.
        const interleaved = previousEdit && (previousEdit.interleaved || serialized(previousEdit.after) !== serialized(change.before));
        edits.set(change.screenId, { ...change, before: previousEdit ? previousEdit.before :
          serialized(start) === serialized(change.before) ? start : change.before,
          ...(interleaved ? { interleaved: true } : {}) });
      }
    }
    return result;
  }

  async function dispatch(tool: string, id: string, input: Record<string, unknown>, signal: AbortSignal, turn?: DesignTurn, target?: PreviewTarget) {
    const { boardId, screenId } = input;
    switch (tool) {
      case 'design.board.list': return store.list(id);
      case 'design.board.remove': return store.trashBoard(id, boardId, turn ? 'agent' : 'owner', signal);
      case 'design.board.create': return store.create(id, name(input.title));
      case 'design.board.add_sample': {
        const sample = await loadSampleBoard(signal);
        signal.throwIfAborted();
        const { id: boardId, title, revision } = await store.create(id, sampleBoardTitle, sample);
        return { id: boardId, title, revision, route: designPath(id, boardId) };
      }
      case 'design.board.open': {
        const { drawing, ...board } = publicBoard(await store.read(id, boardId));
        const route = designPath(id, board.id);
        if (!turn) return { ...board, ...(drawing ? { drawing } : {}), route };
        // Agents get the owner's free drawing as a short summary, not raw stroke data.
        return { ...board, route, ...(drawing?.length ? { drawingSummary: drawingSummary(drawing) } : {}) };
      }
      case 'design.capture.poll': return captures.poll(id, designId(boardId, 'board'), designId(input.viewId, 'view'), input.busy === true);
      case 'design.screen.measure': {
        await captures.measure(id, designId(boardId, 'board'), designId(screenId, 'screen'), input.revision, input.contentHeight, signal);
        return {};
      }
      case 'design.image.read': {
        const { asset, bytes } = await assets.read(id, boardId === undefined ? undefined : designId(boardId, 'board'), input.assetId);
        return { content: [{ type: 'text', text: asset.name + ' · ' + asset.width + ' × ' + asset.height + ' px' },
          { type: 'image', mimeType: asset.mimeType, data: bytes.toString('base64') }] };
      }
      case 'design.preview.poll': return previewShots.poll(id, designId(input.viewId, 'view'), input.busy === true,
        input.windowId === undefined ? undefined : designId(input.windowId, 'window'));
      case 'design.preview.capture': {
        const board = designId(boardId, 'board');
        if (input.face === 'phone' && !target?.phoneHtml) invalid('The Expo web build is unavailable.');
        if (input.screen !== undefined && !target?.screen) invalid('Open the app to select a screen.');
        const label = input.name === undefined ? target?.phoneHtml ? 'Expo web · 390 × 844' : 'Preview screenshot' : text(input.name, 120, 'name');
        const asset = await previewShots.request(id, board, label, signal, target);
        return { content: [{ type: 'text', text: 'Added "' + asset.name + '" (' + asset.width + ' × ' + asset.height + ' px) to the board as a reference image.' }] };
      }
      case 'design.image.add':
        return assets.addFromAppFile(id, designId(boardId, 'board'), text(input.path, 300, 'path'),
          input.name === undefined ? undefined : text(input.name, 120, 'name'), signal);
      case 'design.screen.capture': {
        const { screen, boardId: key } = await find(id, boardId, screenId);
        const { contentHeight, tiles } = await captures.rasterize(id, key, screen, signal);
        return { content: [
          { type: 'text', text: screen.title + ' · revision ' + screen.revision + ' · ' + frames[screen.frame].width + ' × ' + contentHeight + ' CSS px (top to bottom)' },
          ...imageBlocks(tiles),
        ] };
      }
      case 'design.screen.read': {
        const { boardId: key, screen } = await find(id, boardId, screenId);
        if (input.prepareCapture === true) await captures.rasterize(id, key, screen, signal);
        return screen;
      }
      case 'design.screen.add': return changeScreens(id, boardId, signal, turn, (board) => {
        if (board.screens.length >= 50) invalid('A board can hold up to 50 screens.');
        const previous: Screen = { id: randomUUID(), title: 'Untitled screen', frame: 'phone',
          x: Math.max(0, ...board.screens.map(screen => screen.x + frames[screen.frame].width * (screen.scale ?? 1) + 48),
            ...(board.assets ?? []).map(asset => asset.x + referenceSize(asset).width * (asset.scale ?? 1) + 48)),
          y: 0, html: '<h1>Untitled screen</h1>', contentHeight: frames.phone.height, revision: 0 };
        const screen = patch(input, previous);
        board.screens.push(screen);
        return screen;
      });
      case 'design.screen.update':
      case 'design.screen.duplicate':
      case 'design.screen.remove': return changeScreens(id, boardId, signal, turn, (board) => {
        const screen = pick(board.screens, screenId);
        if (input.revision !== screen.revision) invalid('Stale screen revision. Read the screen before editing it.');
        const index = board.screens.indexOf(screen);
        if (tool === 'design.screen.remove') {
          board.screens.splice(index, 1);
          board.removed.push(screen);
          (board.removedTrash ??= {})[screen.id] = trashRecord('Screen', screen.id, screen.title, turn ? 'agent' : 'owner');
          return screen;
        }
        if (tool === 'design.screen.duplicate') {
          if (board.screens.length >= 50) invalid('A board can hold up to 50 screens.');
          const copy = { ...screen, id: randomUUID(), title: screen.title.slice(0, 93) + ' (copy)',
            x: screen.x + frames[screen.frame].width * (screen.scale ?? 1) + 48, revision: 1 };
          board.screens.push(copy);
          return copy;
        }
        return board.screens[index] = patch(input, screen);
      });
      case 'design.undo_turn': {
        const turnId = designId(input.turnId, 'turn');
        let outcome = { revision: 0, conflicts: [] as string[] };
        let inverse: ReturnType<typeof reverseChanges>;
        let target: NonNullable<Awaited<ReturnType<typeof store.read>>['turns']>[number];
        await store.change(id, boardId, signal, board => {
          const positions = new Map(board.screens.map((screen, index) => [screen.id, index]));
          const tombstones = new Map(board.removed.map(screen => [screen.id, screen]));
          for (const [screenId, before] of Object.entries(inverse.patch)) {
            const index = positions.get(screenId);
            const current = index === undefined ? tombstones.get(screenId) : board.screens[index];
            const contentHeight = current && current.html === before.html && current.frame === before.frame ? current.contentHeight : before.contentHeight;
            const screen = { ...before, revision: Math.max(before.revision, current?.revision ?? 0) + 1, contentHeight };
            if (index === undefined) board.screens.push(screen);
            else board.screens[index] = screen;
            tombstones.delete(screenId);
            if (board.removedTrash) delete board.removedTrash[screenId];
          }
          const remove = new Set(inverse.needsDelete);
          board.screens = board.screens.filter(screen => {
            if (!remove.has(screen.id)) return true;
            tombstones.set(screen.id, screen);
            (board.removedTrash ??= {})[screen.id] = trashRecord('Screen', screen.id, screen.title, turn ? 'agent' : 'owner');
            return false;
          });
          board.removed = [...tombstones.values()];
          target.undone = true;
          outcome = { revision: board.revision + 1, conflicts: [] };
        }, { expected: board => {
          const record = board.turns?.find(item => item.turnId === turnId && !item.undone);
          if (!record) invalid('This turn is not available to undo.');
          target = record;
          inverse = reverseChanges(record.changes.map(({ screenId, before, after }) => ({ path: screenId, before, after })),
            Object.fromEntries(board.screens.map(screen => [screen.id, screen])), (a, b) => serialized(a) === serialized(b));
          const conflicts = [...new Set([
            ...record.changes.filter(change => change.interleaved).map(change => change.screenId),
            ...inverse.conflicts,
          ])];
          if (!conflicts.length) return true;
          outcome = { revision: board.revision, conflicts };
          return false;
        } });
        return outcome;
      }
      case 'design.sketch.add': return store.change(id, boardId, signal, (board) => {
        const { kind } = input;
        if (kind !== 'note' && kind !== 'arrow' && kind !== 'box') invalid('Choose note, arrow or box.');
        if (board.sketch.length >= 250) invalid('A board can hold up to 250 sketch marks.');
        const mark: SketchMark = { id: randomUUID(), kind, x: coordinate(input.x), y: coordinate(input.y),
          ...(input.text === undefined ? {} : { text: text(input.text, 240, 'note') }) };
        board.sketch.push(mark);
        return mark;
      });
      case 'design.board.arrange': {
        const items = placements(input.items, false);
        let revision = 0;
        const moved = await changeScreens(id, boardId, signal, turn, (board) => {
          board.assets ??= [];
          const result = arrange(board, items, { strict: true });
          revision = board.revision + 1;
          return result;
        });
        return { revision, moved };
      }
      case 'design.board.layout': {
        // The owner's board editor saves moves and drawing together, one revision per save.
        if (turn) invalid('Agents move board items with design.board.arrange and add marks with design.sketch.add.');
        const items = placements(input.items, true);
        const drawing = drawingElements(input.drawing);
        if (!Number.isSafeInteger(input.expectedRevision)) invalid('Invalid board revision.');
        let revision = 0;
        // A measurement can land between the editor's read and its save. Layout still applies;
        // drawing versions decide which copy of each element wins.
        await changeScreens(id, boardId, signal, undefined, (board) => {
          board.assets ??= [];
          arrange(board, items, { strict: false });
          saveDrawing(board, drawing, { current: board.revision === input.expectedRevision });
          revision = board.revision + 1;
        });
        return { revision };
      }
      default: return invalid('Unknown Design action.');
    }
  }
  return { designId, dispatch, readForAgent, assets, captures, previewShots, beginTurn, finishTurn, listTrash: store.listTrash, settleTrash: store.settleTrash, readView: store.readView, openView: store.openView };
}
