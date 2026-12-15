export const frames = {
  phone: { width: 390, height: 640, maxHeight: 2600 },
  tablet: { width: 768, height: 900, maxHeight: 3600 },
  desktop: { width: 1280, height: 800, maxHeight: 6000 },
} as const;

export type Frame = keyof typeof frames;
export type Screen = {
  id: string; title: string; frame: Frame; x: number; y: number; html: string;
  revision: number; contentHeight: number;
  /** On-board size from resizing the card; 1 when absent. Captures and Build in app ignore it. */
  scale?: number;
};
export type ScreenPatch = Partial<Pick<Screen, 'title' | 'frame' | 'x' | 'y' | 'html'>>;
export type SketchMark = { id: string; kind: 'note' | 'arrow' | 'box'; x: number; y: number; text?: string; appearance?: 'section-heading' };
type BoardIdentity = { id: string; title: string; revision: number };
export type BoardSummary = BoardIdentity & { screenCount: number; updatedAt: string };
export type ImageMime = 'image/png' | 'image/jpeg';
export type ReferenceImage = { id: string; name: string; mimeType: ImageMime; width: number; height: number; x: number; y: number; scale?: number };
/** Free drawing from the board editor, stored as Excalidraw element JSON. Sketch marks keep their mark ID here. */
export type DrawingElement = Record<string, unknown> & { id: string; type: string; x: number; y: number; version: number; isDeleted?: boolean };
/** Where to put a screen, reference image or sketch mark. scale 1 is natural size. */
export type BoardPlacementInput = { id: string; x: number; y: number; scale?: number; width?: number; height?: number };
export const minItemScale = 0.2;
export const maxItemScale = 4;
export const maxDrawingElements = 2000;
export const maxDrawingChars = 450_000;
export const maxReferenceBytes = 8 * 1024 * 1024;
export const maxReferenceSide = 8000;
export const captureTileHeight = 900;
export const maxCapturePayload = 12 * 1024 * 1024;
export const referenceSize = ({ width, height }: Pick<ReferenceImage, 'width' | 'height'>) => {
  const scale = Math.min(1, 390 / width, 720 / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
};
export type DesignTurnSummary = { turnId: string; at: string; changed: number; undone?: boolean };
export type DesignUndo = { revision: number; conflicts: string[] };
export type DesignBoard = BoardIdentity & { screens: Screen[]; sketch: SketchMark[]; assets: ReferenceImage[]; turns: DesignTurnSummary[]; drawing?: DrawingElement[] };
export type DrawingSummary = { elements: number; text: { id: string; x: number; y: number; text: string }[] };
export type CaptureWork = { requestId: string; screen: Screen };

export type OpenBoard = DesignBoard & { route: string; drawingSummary?: DrawingSummary };

type App = { id: string };
type Board = App & { boardId: string };
type ScreenInput = Board & { screenId: string };
export type DesignOperations = {
  'design.board.remove': { input: { id: string; boardId: string }; output: object };
  'design.board.list': { input: App; output: BoardSummary[] };
  'design.board.create': { input: App & { title: string }; output: DesignBoard };
  'design.board.add_sample': { input: App; output: BoardIdentity & { route: string } };
  'design.board.open': { input: Board & { navigate?: boolean }; output: OpenBoard };
  'design.view.read': { input: App; output: { lastBoardId: string | null } };
  'design.view.open': { input: Board; output: DesignBoard };
  'design.screen.add': { input: Board & ScreenPatch; output: Screen };
  'design.screen.update': { input: ScreenInput & ScreenPatch & { revision: number }; output: Screen };
  'design.screen.duplicate': { input: ScreenInput & { revision: number }; output: Screen };
  'design.screen.remove': { input: ScreenInput & { revision: number }; output: Screen };
  'design.screen.read': { input: ScreenInput & { prepareCapture?: true }; output: Screen };
  'design.capture.poll': { input: Board & { viewId: string; busy?: boolean }; output: CaptureWork | null };
  'design.preview.poll': { input: App & { viewId: string; windowId?: string; busy?: boolean };
    output: { requestId: string; revision?: string; phoneHtml?: string; screen?: string } | null };
  'design.screen.measure': { input: ScreenInput & { revision: number; contentHeight: number }; output: object };
  'design.undo_turn': { input: Board & { turnId: string }; output: DesignUndo };
  'design.sketch.add': { input: Board & Omit<SketchMark, 'id' | 'appearance'>; output: SketchMark };
  'design.board.arrange': { input: Board & { items: BoardPlacementInput[] }; output: { revision: number; moved: string[] } };
  'design.board.layout': { input: Board & { expectedRevision: number; items: BoardPlacementInput[]; drawing: DrawingElement[] }; output: { revision: number } };
};
