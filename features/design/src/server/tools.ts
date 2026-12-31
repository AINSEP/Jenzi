import { embedAppScreenPictures, screenResources, maxScreenHtml, type ReadScreenAsset } from './screen-pictures.ts';
import { randomUUID } from 'node:crypto';
import { bindCanvasDesignCommands, type CanvasScreen, type CanvasSnapshot } from '@jini-ai/canvas';
import { frames, maxItemScale, minItemScale, referenceSize,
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
  'design.board.list': {
    description:
      'List all active Design boards for the current app workspace.\n' +
      'Use when: finding existing Design board IDs, titles, screen counts, or checking whether a board already exists before creating one.\n' +
      'Don\'t use when: reading the screens, images, or notes inside a specific board — use design.board.open instead; listing trashed boards — use trash.list instead.\n' +
      'Arguments: None.\n' +
      'Returns: Array of board summaries { id, title, revision, updatedAt, screenCount } sorted by title. Pass id as boardId to other design.* tools.\n' +
      'Side effects: None; read-only.\n' +
      'Fails when: the active app is missing or its Design folder path is invalid (ToolInputError).\n' +
      'Keywords: design boards, mockups list, wireframes. Example requests: "Show me the design boards in this app"; "Which design boards do we already have?".',
    risk: 'read', properties: {},
  },
  'design.board.create': {
    description:
      'Create a new empty Design board in the current app workspace.\n' +
      'Use when: starting a fresh blank canvas for mockups, reference images, or sketches.\n' +
      'Don\'t use when: wanting a starter board prefilled with sample screens — use design.board.add_sample instead; adding a screen to an existing board — use design.screen.add instead.\n' +
      'Arguments: title (required string, 1–100 chars after trimming): display title for the new board.\n' +
      'Returns: Newly created board { id, title, revision, screens, sketch, assets, turns }. Use id as boardId in subsequent design.* calls.\n' +
      'Side effects: Writes a new board JSON file in the app\'s design/boards directory; does not navigate the shell window (use apps.open with tab Design to show it).\n' +
      'Fails when: title is empty/non-string/over 100 chars, or the app or Design storage path is invalid (ToolInputError).\n' +
      'Keywords: new design board, blank canvas, create mockup board. Example requests: "Create a new design board called Onboarding"; "Make an empty board for my UI ideas".',
    risk: 'write', properties: title, required: ['title'],
  },
  'design.board.add_sample': {
    description:
      'Create a new Design board prefilled with twelve editable monochrome mobile screens in three styles.\n' +
      'Use when: the user wants example/template wireframe screens to explore or customize on a new board.\n' +
      'Don\'t use when: creating an empty board — use design.board.create instead; adding one custom HTML screen to an existing board — use design.screen.add instead.\n' +
      'Arguments: None.\n' +
      'Returns: { id, title, revision, route } for the newly created sample board. Use id with design.board.open or apps.open.\n' +
      'Side effects: Creates a new board JSON file containing the sample screens and sketch marks; does not open, navigate to, or replace any existing board.\n' +
      'Fails when: sample board data cannot be loaded, the request is aborted, or app/Design storage is invalid (ToolInputError).\n' +
      'Keywords: sample board, starter mockups, template screens. Example requests: "Add a sample design board so I can see how it works"; "Create a starter board with example mobile screens".',
    risk: 'write', properties: {},
  },
  'design.board.remove': {
    description:
      'Move a Design board and its screens to Trash so it can be restored later.\n' +
      'Use when: the user asks to delete or trash an entire Design board.\n' +
      'Don\'t use when: removing only one screen from a board — use design.screen.remove instead; permanently deleting trashed items — use trash.purge instead; trashing an entire app — use apps.trash instead.\n' +
      'Arguments: boardId (required string UUID): board ID obtained from design.board.list.\n' +
      'Returns: {}.\n' +
      'Side effects: Marks the board (including its screens) as trashed on disk so it appears in trash.list and can be restored via trash.restore; does not permanently erase stored files.\n' +
      'Fails when: boardId is invalid, the board is not found, or the board is already in Trash (ToolInputError).\n' +
      'Keywords: delete board, trash design board, remove mockup board. Example requests: "Delete this design board"; "Move the old wireframe board to Trash".',
    risk: 'write', properties: board, required: boardRequired, inputExample: { boardId: 'board-example' },
  },
  'design.board.open': {
    description:
      'Read a Design board\'s screens, reference images, sketch marks, recent AI turns, and route without navigating the window.\n' +
      'Use when: inspecting what is on a Design board, obtaining screenIds, revisions, assetIds, or turnIds, or getting the board\'s route.\n' +
      'Don\'t use when: navigating the user\'s window to the Design board — use apps.open with page "design" and boardId instead; reading a screen\'s visual PNG capture — use design.screen.read or design.screen.capture instead; listing all boards — use design.board.list instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); navigate (optional boolean, legacy and ignored).\n' +
      'Returns: { id, title, revision, screens, sketch, assets, turns, route, drawingSummary? } where drawingSummary summarizes freehand text/element counts instead of raw stroke arrays.\n' +
      'Side effects: None; read-only and never moves the shell window.\n' +
      'Fails when: boardId is invalid or the board is missing or in Trash (ToolInputError).\n' +
      'Keywords: read design board, inspect mockups, board contents. Example requests: "What screens are on my design board?"; "Check the layout and notes on the Onboarding board".',
    risk: 'read',
    properties: { ...board, navigate: { type: 'boolean', description: 'Legacy input, ignored.' } }, required: boardRequired, inputExample: { boardId: 'board-example' },
  },
  'design.screen.add': {
    description:
      'Add an HTML/CSS mockup as one movable card on a Design board.\n' +
      'Use when: creating a phone, tablet, or desktop mockup whose layout is edited through its HTML. Use design.sketch.add for independently movable notes, arrows, and boxes.\n' +
      'Don\'t use when: editing an existing screen — use design.screen.update instead; copying an existing screen — use design.screen.duplicate instead; adding a PNG/JPEG image — use design.image.add instead; writing real app source code — use workspace.write_files instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); title (required string, 1–100 chars); frame (required: "phone", "tablet", or "desktop"); html (required string up to 1,000,000 chars of plain HTML and <style> CSS, no scripts or remote resources; use a saved app PNG or JPEG path such as assets/photo.png in img src, or a base64 PNG, JPEG, WebP or GIF data: URL in img src or CSS url()); x and y (optional canvas pixel numbers within ±100,000; default places the card to the right of existing items at y=0).\n' +
      'Returns: Created Screen { id, title, frame, x, y, html, contentHeight, revision }. Use id and revision for later edits.\n' +
      'Side effects: Appends the screen to the board JSON, increments board revision, and records the change in the active AI design turn for design.undo_turn; does not modify app source files.\n' +
      'Fails when: board is missing/trashed, board already has 50 screens, or boardId/title/frame/html/x/y is invalid (ToolInputError).\n' +
      'Keywords: add screen, create mockup, design screen. Example requests: "Add a login phone screen to my design board"; "Mock up a desktop dashboard screen on this board".',
    risk: 'write', properties: { ...board, ...fields }, required: ['boardId', 'title', 'frame', 'html'], inputExample: { boardId: 'board-example', title: 'Example screen', frame: 'phone', html: '<main>Example</main>' },
  },
  'design.screen.update': {
    description:
      'Patch one or more fields of an existing Design screen using its current revision.\n' +
      'Use when: updating a screen\'s title, HTML/CSS, frame size, or canvas position on a Design board.\n' +
      'Don\'t use when: adding a brand-new screen — use design.screen.add instead; moving or scaling multiple items at once — use design.board.arrange instead; editing live app source code — use workspace.write_files instead.\n' +
      'Arguments: boardId (required string UUID); screenId (required string UUID, from design.board.open); revision (required integer matching the screen\'s current revision); plus any optional fields to change: title (1–100 chars), frame ("phone" | "tablet" | "desktop"), html (plain HTML/CSS up to 1,000,000 chars; pictures as in design.screen.add), x, y (within ±100,000).\n' +
      'Returns: Updated Screen with revision incremented by 1.\n' +
      'Side effects: Updates only the supplied fields in the board JSON, increments screen and board revisions, and records the edit for design.undo_turn; does not modify app code.\n' +
      'Fails when: board or screen is missing, revision does not match the current screen revision (ToolInputError: stale revision — call design.screen.read first), or any field fails validation (ToolInputError).\n' +
      'Keywords: edit screen, update mockup, revise design. Example requests: "Change the header color on my signup mockup"; "Update the copy on the home screen card".',
    risk: 'write', properties: { ...version, ...fields }, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1, title: 'Updated screen' },
  },
  'design.screen.duplicate': {
    description:
      'Duplicate an existing Design screen onto the same board beside the original.\n' +
      'Use when: creating a variant or copy of an existing mockup screen to iterate on.\n' +
      'Don\'t use when: creating a screen from scratch — use design.screen.add instead; modifying the original screen in place — use design.screen.update instead.\n' +
      'Arguments: boardId (required string UUID); screenId (required string UUID, from design.board.open); revision (required integer matching the screen\'s current revision).\n' +
      'Returns: New Screen copy (title suffixed with " (copy)", placed 48 px to the right, revision 1).\n' +
      'Side effects: Appends the copied screen to the board JSON and records it in the active AI design turn; leaves the original screen untouched.\n' +
      'Fails when: board or screen is missing, revision is stale, or the board already has 50 screens (ToolInputError).\n' +
      'Keywords: duplicate screen, copy mockup, clone design. Example requests: "Make a copy of the checkout screen so we can try another layout"; "Duplicate this mockup card".',
    risk: 'write', properties: version, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1 },
  },
  'design.screen.remove': {
    description:
      'Remove a screen from a Design board and move it to Trash without deleting its stored data.\n' +
      'Use when: taking an unwanted screen off a Design board while keeping it recoverable via Trash or undo.\n' +
      'Don\'t use when: trashing the entire board — use design.board.remove instead; permanently deleting trashed screens — use trash.purge instead.\n' +
      'Arguments: boardId (required string UUID); screenId (required string UUID, from design.board.open); revision (required integer matching the screen\'s current revision).\n' +
      'Returns: The removed Screen object.\n' +
      'Side effects: Moves the screen from active screens into board Trash and records the change in the active AI design turn; can be restored via design.undo_turn or trash.restore.\n' +
      'Fails when: board or screen is missing or revision is stale (ToolInputError).\n' +
      'Keywords: remove screen, delete mockup, trash screen. Example requests: "Remove the old settings screen from this board"; "Delete that mockup card".',
    risk: 'write', properties: version, required: versionRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example', revision: 1 },
  },
  'design.screen.read': {
    description:
      'Read a Design screen\'s editable HTML, frame, position, current revision, and PNG capture when available.\n' +
      'Use when: inspecting a screen\'s exact HTML and revision before editing it, or viewing a screen\'s rendered image if Design is open or already cached.\n' +
      'Don\'t use when: listing all screens on a board — use design.board.open instead; forcing a live PNG screenshot capture (which fails clearly if Design is closed) — use design.screen.capture instead; reading a reference PNG/JPEG image — use design.image.read instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); screenId (required string UUID, from design.board.open).\n' +
      'Returns: structuredContent with Screen { id, title, frame, x, y, html, contentHeight, revision }, JSON text, plus PNG image tile blocks if a cached or live capture is available.\n' +
      'Side effects: May rasterize and cache PNG tiles (updating measured contentHeight) when the board is open in Design; does not edit HTML or increment screen revision.\n' +
      'Fails when: boardId or screenId is invalid or the board/screen is not found (ToolInputError).\n' +
      'Keywords: read screen, inspect mockup html, view design screen. Example requests: "Read the HTML for my onboarding mockup"; "Inspect the home screen card and its latest revision".',
    risk: 'read', properties: target, required: screenRequired, inputExample: { boardId: 'board-example', screenId: 'screen-example' },
  },
  'design.image.read': {
    description:
      'Read a Design board reference PNG or JPEG image so the assistant can inspect it visually.\n' +
      'Use when: viewing a reference screenshot or image asset already attached to a Design board.\n' +
      'Don\'t use when: reading an editable HTML screen — use design.screen.read instead; adding a new reference image to a board — use design.image.add instead; capturing the live app Preview — use design.preview.capture instead.\n' +
      'Arguments: assetId (required string UUID, obtained from design.board.open assets[]); boardId (optional string UUID — narrows lookup to one board; searches all boards if omitted).\n' +
      'Returns: Text label "<name> · <width> × <height> px" and an inline base64 PNG or JPEG image block.\n' +
      'Side effects: None; read-only.\n' +
      'Fails when: assetId or boardId is invalid or the reference image is not found on the app\'s boards (ToolInputError).\n' +
      'Keywords: view reference image, read board picture, inspect screenshot. Example requests: "Look at the reference image I dropped on the board"; "Inspect that screenshot asset on my design board".',
    risk: 'read', properties: { ...board, assetId: { type: 'string' } }, required: ['assetId'], inputExample: { boardId: 'board-example', assetId: 'asset-example' },
  },
  'design.image.add': {
    description:
      'Attach a PNG or JPEG from this app\'s files onto a Design board as a reference image.\n' +
      'Use when: placing an app image file (PNG/JPEG) or a source module exporting a base64 image data URI onto a Design board as a reference.\n' +
      'Don\'t use when: capturing a screenshot of the live app Preview — use design.preview.capture instead; adding an editable HTML screen — use design.screen.add instead; reading an existing board image — use design.image.read instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); path (required relative file path inside this app, up to 300 chars, e.g. core/assets/hero.png — never pass raw image bytes or base64); name (optional label up to 120 chars; defaults to filename).\n' +
      'Returns: ReferenceImage { id, name, mimeType, width, height, x, y }. Reposition or resize it with design.board.arrange.\n' +
      'Side effects: Copies the validated PNG/JPEG bytes into the board\'s .assets folder and appends the reference image to the board JSON; does not edit app source files.\n' +
      'Fails when: path is invalid/missing/escapes app files/too large/neither PNG/JPEG nor contains a base64 image data URI, image exceeds 8000 px per side, or boardId/name is invalid (ToolInputError).\n' +
      'Keywords: add reference image, place picture on board, import app image. Example requests: "Put my app\'s hero PNG onto the design board"; "Add this local image file to my mockup board".',
    risk: 'write',
    properties: { ...board, path: { type: 'string', description: 'File path inside this app.' }, name: { type: 'string', description: 'Optional label. Defaults to the file name.' } },
    required: ['boardId', 'path'], inputExample: { boardId: 'board-example', path: 'core/assets/hero.png' },
  },
  'design.preview.capture': {
    description:
      'Capture a PNG screenshot of the running app Preview and save it onto a Design board as a reference image.\n' +
      'Use when: saving a visual snapshot of the app\'s web Preview or Expo web mobile build (390×844) onto a Design board for review or comparison.\n' +
      'Don\'t use when: capturing an editable Design HTML screen — use design.screen.capture instead; taking a screenshot of a real Android device — use workspace.android_phone with action "screenshot" instead; capturing a real iPhone via Expo bridge — use workspace.phone_control with action "capture" instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); name (optional label up to 120 chars); face (optional: "web" default or "phone" for the 390×844 Expo web build — never a native device); screen (optional app-defined screen/sheet ID matching ^[a-zA-Z0-9_-]{1,64}$ with a data-jenzi-screen marker — never a URL).\n' +
      'Returns: Text confirmation noting the saved reference image\'s name and pixel dimensions.\n' +
      'Side effects: Uses the active app window\'s Preview to render a screenshot and saves it into the board\'s .assets directory and JSON; does not modify app source files.\n' +
      'Fails when: there is no active window, owner asked to stay on another tab, face/screen/name/boardId is invalid, the app lacks that face, Expo web build is unavailable, source changed since last workspace.read, Preview is closed or does not answer within 15 s of starting the capture (ToolInputError / BadRequest).\n' +
      'Keywords: screenshot preview, capture running app, save preview to board. Example requests: "Take a screenshot of my app preview and put it on the design board"; "Capture the phone web preview of the player screen onto the board".',
    risk: 'write',
    properties: { ...board, name: { type: 'string', description: 'Optional label, for example the screen name.' },
      face: { type: 'string', enum: ['web', 'phone'] }, screen: { type: 'string', description: 'A screen or sheet id, for example player. Letters, digits, underscores and dashes only.' } },
    required: ['boardId'], inputExample: { boardId: 'board-example', name: 'Home screen' },
  },
  'design.screen.capture': {
    description:
      'Render and capture a Design screen\'s current revision as PNG tiles while its board is open in Design.\n' +
      'Use when: you specifically need fresh rendered PNG tiles and measured pixel height for an editable Design screen.\n' +
      'Don\'t use when: you also need the screen\'s HTML or want to succeed even if Design is closed — use design.screen.read instead; capturing the live app Preview — use design.preview.capture instead.\n' +
      'Arguments: screenId (required string UUID, from design.board.open); boardId (optional string UUID — searches all boards if omitted).\n' +
      'Returns: Text summary ("<title> · revision <n> · <width> × <contentHeight> CSS px (top to bottom)") followed by top-to-bottom PNG image tile blocks.\n' +
      'Side effects: Caches rendered PNG tiles in memory and may persist the screen\'s measured contentHeight without changing board updatedAt or screen revision.\n' +
      'Fails when: screen/board is not found, the board is not open in Design, the capture renderer is busy (8+ jobs), the screen changes mid-capture, rendering fails, or capture times out after 13 s (ToolInputError).\n' +
      'Keywords: capture mockup, render design screen, screen screenshot. Example requests: "Take a picture of my mockup screen so we can check spacing"; "Render the current design screen as an image".',
    risk: 'read', properties: target, required: ['screenId'], inputExample: { screenId: 'screen-example' },
  },
  'design.undo_turn': {
    description:
      'Undo all screen changes made during one recent AI turn on a Design board.\n' +
      'Use when: the user asks to revert the assistant\'s recent Design board edits.\n' +
      'Don\'t use when: undoing source code edits to the app — use workspace.undo_turn instead; restoring a single trashed board or screen from Trash — use trash.restore instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); turnId (required string UUID, from turns[].turnId returned by design.board.open).\n' +
      'Returns: { revision, conflicts: string[] }. When conflicts is non-empty, no screens were changed.\n' +
      'Side effects: When conflict-free, restores previous screen versions, moves turn-created screens to Trash after owner approval in chat, increments board revision, and marks the turn undone; does not alter app source files or sketch marks.\n' +
      'Fails when: boardId or turnId is invalid, the board is missing/trashed, or the turn is unknown or already undone (ToolInputError).\n' +
      'Keywords: undo design, revert mockup edits, roll back board. Example requests: "Undo the changes you just made to my design board"; "Revert the last AI turn on this board".',
    risk: 'write', properties: { ...board, turnId: { type: 'string' } }, required: ['boardId', 'turnId'], inputExample: { boardId: 'board-example', turnId: 'turn-example' },
  },
  'design.sketch.add': {
    description:
      'Add a sticky note, arrow, or box annotation onto a Design board.\n' +
      'Use when: placing callout notes, arrows, or grouping boxes on a Design board alongside mockups.\n' +
      'Don\'t use when: adding an editable HTML screen — use design.screen.add instead; moving existing notes or screens — use design.board.arrange instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); kind (required: "note", "arrow", or "box"); x and y (required finite canvas pixel numbers within ±100,000); text (optional string, up to 240 chars).\n' +
      'Returns: Created SketchMark { id, kind, x, y, text? }. Use id with design.board.arrange to reposition it later.\n' +
      'Side effects: Appends the sketch mark to the board JSON and increments board revision; does not modify screens or app source code.\n' +
      'Fails when: boardId/kind/x/y/text is invalid, or the board is missing/trashed (ToolInputError).\n' +
      'Keywords: sticky note, board annotation, sketch arrow. Example requests: "Put a sticky note next to the login mockup"; "Add a callout box explaining the checkout flow".',
    risk: 'write', properties: { ...board, ...position, kind: { type: 'string', enum: ['note', 'arrow', 'box'] }, text: { type: 'string' } }, required: ['boardId', 'kind', 'x', 'y'], inputExample: { boardId: 'board-example', kind: 'note', x: 0, y: 0 },
  },
  'design.board.arrange': {
    description:
      'Move or proportionally resize screens, reference images, and sketch marks on a Design board.\n' +
      'Use when: organizing layout, spacing cards cleanly, or resizing screens/reference images on a Design board.\n' +
      'Don\'t use when: editing a screen\'s HTML, title, or device frame — use design.screen.update instead; adding a new annotation — use design.sketch.add instead.\n' +
      'Arguments: boardId (required string UUID, from design.board.list); items (required array of 1–100 objects { id, x, y, scale? } where id comes from design.board.open, x/y are top-left canvas pixels within ±100,000, and optional scale resizes screens/images proportionally between 0.2 and 4; omit scale to keep current size).\n' +
      'Returns: { revision, moved: string[] } with the updated board revision and the IDs whose position or scale actually changed.\n' +
      'Side effects: Updates coordinates/scales on matching screens (incrementing their revision), assets, and sketch marks in one board revision, recorded in the active AI design turn; does not change screen HTML.\n' +
      'Fails when: boardId is invalid, board is missing/trashed, items is empty, coordinates or scale are invalid, or any item id is not found on the board (ToolInputError).\n' +
      'Keywords: arrange board, move mockups, organize canvas. Example requests: "Line up all my design screens neatly in a row"; "Move the reference screenshot next to the home mockup and scale it down".',
    risk: 'write',
    properties: { ...board, items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, ...position, scale: { type: 'number' } }, required: ['id', 'x', 'y'] } } },
    required: ['boardId', 'items'], inputExample: { boardId: 'board-example', items: [{ id: 'screen-example', x: 480, y: 0 }] as { id: string; x: number; y: number }[] },
  },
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
function coordinate(value: unknown, field: 'x' | 'y') {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 100_000) {
    invalid(`"${field}" must be a number from -100000 to 100000.`);
  }
  return value;
}
function placements(value: unknown, allowEmpty: boolean): BoardPlacementInput[] {
  if (!Array.isArray(value) || (!allowEmpty && !value.length)) invalid('Send at least one item to arrange.');
  return value.map(item => {
    if (!item || typeof item !== 'object') invalid('Each item must be an object with "id", "x", "y" and optional "scale".');
    const { id, x, y, scale, width, height } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 100) invalid('Each item needs an "id" from design.board.open.');
    const size = (value: unknown, field: string) => {
      if (value === undefined) return undefined;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) invalid(`"${field}" must be a number above 0.`);
      return value;
    };
    return { id, x: coordinate(x, 'x'), y: coordinate(y, 'y'), scale: size(scale, 'scale'),
      width: size(width, 'width'), height: size(height, 'height') };
  });
}
type BoardLayout = Pick<DesignBoard, 'screens' | 'assets' | 'sketch' | 'drawing'>;
// The board editor owns this JSON. Validate its shape; leave the drawing details to the editor.
const drawingTypes = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'frame']);
function drawingElements(value: unknown): DrawingElement[] {
  if (!Array.isArray(value)) invalid('Invalid drawing.');
  const ids = new Set<string>();
  // Pictures need files the board does not store. Reference images come in through upload and drop instead.
  return value.filter(element => drawingTypes.has((element as DrawingElement | null)?.type as string)).map(element => {
    const row = element as DrawingElement;
    if (typeof row.id !== 'string' || !row.id || row.id.length > 100 || ids.has(row.id)) invalid('Invalid drawing element.');
    if (!Number.isSafeInteger(row.version) || (row.isDeleted !== undefined && typeof row.isDeleted !== 'boolean')) invalid('Invalid drawing element.');
    coordinate(row.x, 'x');
    coordinate(row.y, 'y');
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
    if (mark.kind === 'note' && typeof text === 'string') mark.text = text;
    return true;
  });
  board.drawing = kept;
}
function drawingSummary(drawing: DrawingElement[]) {
  const text = drawing.filter(row => typeof row.text === 'string' && row.text.trim()).slice(0, 50)
    .map(row => ({ id: row.id, x: Math.round(row.x), y: Math.round(row.y), text: String(row.text) }));
  return { elements: drawing.length, text };
}
function frame(value: unknown): Frame {
  if (typeof value !== 'string' || !Object.hasOwn(frames, value)) invalid('Choose phone, tablet or desktop.');
  return value as Frame;
}
// jini-first: glue — project the screen fields into Canvas inside the existing board transaction.
async function editScreen(board: Pick<DesignBoard, 'id' | 'revision' | 'screens' | 'assets'>, appId: string, { input, resources }: { input: Record<string, unknown>; resources?: Screen['resources'] }, signal: AbortSignal, previous?: Screen): Promise<Screen> {
  const canvasScreen = (screen: Screen): CanvasScreen => ({
    ...screen, viewportWidth: frames[screen.frame].width, width: frames[screen.frame].width, height: screen.contentHeight,
  });
  const snapshot: CanvasSnapshot = {
    id: board.id, revision: board.revision, screens: board.screens.map(canvasScreen),
    // Jenzi boards only have standalone screens, and do not store Canvas component links.
    items: [], drawing: [], hotspots: [], components: [], instances: [], tokens: [],
  };
  const commands = bindCanvasDesignCommands({
    store: { read: async () => snapshot, commit: async ({ expectedRevision }) => expectedRevision === board.revision, checkpoints: async () => [], finishTurn: async () => {} },
    policy: { authorize: () => 'allow' },
    html: { elements: () => [] },
  }, {
    ids: { newId: randomUUID },
    policy: { startingRevision: 1, bumpRevisionOnNoOpPatch: true },
    authorize: async () => ({ boardId: board.id, principal: { id: appId }, run: { id: board.id } }),
  }, maxScreenHtml);
  const { title, frame: device, html, x, y } = input;
  const patch = {
    ...(title !== undefined && { title: name(title) }),
    ...(device !== undefined && { frame: frame(device) }),
    ...(html !== undefined && { html: html as string }),
    ...(x !== undefined && { x: x as number }), ...(y !== undefined && { y: y as number }),
  };
  const defaultX = () => Math.max(0, ...board.screens.map(screen => screen.x + frames[screen.frame].width * (screen.scale ?? 1) + 48),
    ...board.assets.map(asset => asset.x + referenceSize(asset).width * (asset.scale ?? 1) + 48));
  const mutation = previous
    ? { command: 'screen.update' as const, screenId: previous.id, revision: input.revision as number, patch }
    : { command: 'screen.add' as const, title: 'Untitled screen', frame: 'phone' as const, html: '<h1>Untitled screen</h1>',
      x: x === undefined ? defaultX() : x as number, ...patch };
  const { value } = await commands.mutate({ appId, boardId: board.id, mutation }, { signal });
  if (!('html' in value) || !value.frame || !value.title) invalid('Invalid screen.');
  const { id, revision, frame: nextFrame, title: nextTitle, html: nextHtml, x: nextX, y: nextY } = value;
  return { id, revision, frame: nextFrame, title: nextTitle, html: nextHtml, x: nextX, y: nextY, resources: html === undefined ? previous?.resources : resources,
    ...(previous?.scale !== undefined && { scale: previous.scale }),
    contentHeight: previous?.frame === nextFrame && previous.html === nextHtml ? previous.contentHeight : frames[nextFrame].height };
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
  readScreenAsset?: ReadScreenAsset;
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

  async function screenInput(appId: string, input: Record<string, unknown>, signal: AbortSignal) {
    const { html } = input;
    if (!ports.readScreenAsset || typeof html !== 'string' || html.length > maxScreenHtml) return { input };
    const embedded = await embedAppScreenPictures(html, appId, signal, ports.readScreenAsset);
    return { input: { ...input, html: embedded }, resources: await screenResources(embedded, appId, signal, ports.readScreenAsset) };
  }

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
    apply: (board: Parameters<Parameters<typeof store.change>[3]>[0]) => T | Promise<T>) {
    const key = designId(boardId, 'board');
    let delta: ScreenChange[] = [];
    const result = await store.change(id, key, signal, async board => {
      const before = new Map(board.screens.map(screen => [screen.id, screen]));
      const result = await apply(board);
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

  async function undoTurn(id: string, input: Record<string, unknown>, signal: AbortSignal, turn?: DesignTurn,
    review?: (boardTitle: string, screens: readonly Screen[]) => Promise<void>) {
    const { boardId } = input;
    const turnId = designId(input.turnId, 'turn');
    function plan(board: Awaited<ReturnType<typeof store.read>>) {
      const record = board.turns?.find(item => item.turnId === turnId && !item.undone);
      if (!record) invalid('This turn is not available to undo.');
      const inverse = reverseChanges(record.changes.map(({ screenId, before, after }) => ({ path: screenId, before, after })),
        Object.fromEntries(board.screens.map(screen => [screen.id, screen])), (a, b) => serialized(a) === serialized(b));
      const conflicts = [...new Set([
        ...record.changes.filter(change => change.interleaved).map(change => change.screenId), ...inverse.conflicts,
      ])];
      return { record, inverse, conflicts };
    }

    let reviewedRevision: number | undefined;
    if (review) {
      const board = await store.read(id, boardId);
      const { inverse, conflicts } = plan(board);
      if (conflicts.length) return { revision: board.revision, conflicts };
      if (inverse.needsDelete.length) {
        await review(board.title, board.screens.filter(screen => inverse.needsDelete.includes(screen.id)));
        reviewedRevision = board.revision;
      }
    }

    let outcome = { revision: 0, conflicts: [] as string[] };
    let inverse: ReturnType<typeof reverseChanges>;
    let target: ReturnType<typeof plan>['record'];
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
      const planned = plan(board);
      inverse = planned.inverse;
      target = planned.record;
      if (planned.conflicts.length) {
        outcome = { revision: board.revision, conflicts: planned.conflicts };
        return false;
      }
      if (review && inverse.needsDelete.length && reviewedRevision !== board.revision) {
        invalid('The board changed while the Trash review was open. Read the latest board before undoing.');
      }
      return true;
    } });
    return outcome;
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
      case 'design.screen.add': return changeScreens(id, boardId, signal, turn, async board => {
        const screen = await editScreen(board, id, await screenInput(id, input, signal), signal);
        board.screens.push(screen);
        return screen;
      });
      case 'design.screen.update': return changeScreens(id, boardId, signal, turn, async board => {
        const screen = pick(board.screens, screenId);
        if (input.revision !== screen.revision) invalid('Stale screen revision. Read the screen before editing it.');
        const next = await editScreen(board, id, await screenInput(id, input, signal), signal, screen);
        board.screens[board.screens.indexOf(screen)] = next;
        return next;
      });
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
        if (board.screens.length >= 50) invalid('A board can hold up to 50 screens.');
        const titles = new Set([...board.screens, ...board.removed].map(item => item.title.toLowerCase()));
        let copyTitle = '';
        for (let number = 1; ; number += 1) {
          const suffix = number === 1 ? ' (copy)' : ` (copy ${number})`;
          copyTitle = screen.title.slice(0, 100 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
          if (!titles.has(copyTitle.toLowerCase())) break;
        }
        const copy = { ...screen, id: randomUUID(), title: copyTitle,
          x: screen.x + frames[screen.frame].width * (screen.scale ?? 1) + 48, revision: 1 };
        board.screens.push(copy);
        return copy;
      });
      case 'design.undo_turn': return undoTurn(id, input, signal, turn);
      case 'design.sketch.add': return store.change(id, boardId, signal, (board) => {
        const { kind } = input;
        if (kind !== 'note' && kind !== 'arrow' && kind !== 'box') invalid('Choose note, arrow or box.');
        const mark: SketchMark = { id: randomUUID(), kind, x: coordinate(input.x, 'x'), y: coordinate(input.y, 'y'),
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
  return { designId, dispatch, undoTurn, readForAgent, assets, captures, previewShots, beginTurn, finishTurn, listTrash: store.listTrash, settleTrash: store.settleTrash, readView: store.readView, openView: store.openView };
}
