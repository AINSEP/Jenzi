export const frames = {
  phone: { width: 390, height: 640, maxHeight: 2600 },
  tablet: { width: 768, height: 900, maxHeight: 3600 },
  desktop: { width: 1280, height: 800, maxHeight: 6000 },
} as const;

export type Frame = keyof typeof frames;
export type Screen = {
  id: string; title: string; frame: Frame; x: number; y: number; html: string;
  revision: number; contentHeight: number;
};
export type ScreenPatch = Partial<Pick<Screen, 'title' | 'frame' | 'x' | 'y' | 'html'>>;
export type SketchMark = { id: string; kind: 'note' | 'arrow' | 'box'; x: number; y: number; text?: string; appearance?: 'section-heading' };
type BoardIdentity = { id: string; title: string; revision: number };
export type BoardSummary = BoardIdentity & { screenCount: number; updatedAt: string };
export type ImageMime = 'image/png' | 'image/jpeg';
export type ReferenceImage = { id: string; name: string; mimeType: ImageMime; width: number; height: number; x: number; y: number };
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
export type DesignBoard = BoardIdentity & { screens: Screen[]; sketch: SketchMark[]; assets: ReferenceImage[]; turns: DesignTurnSummary[] };
export type CaptureWork = { requestId: string; screen: Screen };

export type OpenBoard = DesignBoard & { route: string };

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
  'design.screen.measure': { input: ScreenInput & { revision: number; contentHeight: number }; output: object };
  'design.undo_turn': { input: Board & { turnId: string }; output: DesignUndo };
  'design.sketch.add': { input: Board & Omit<SketchMark, 'id' | 'appearance'>; output: SketchMark };
};

export function designPath(id: string, boardId?: string, screenId?: string) {
  return '/design?' + new URLSearchParams({ app: id, ...(boardId ? { board: boardId } : {}), ...(screenId ? { screen: screenId } : {}) });
}

export function referencePath(id: string, boardId: string, assetId?: string, name?: string) {
  return '/api/design/asset?' + new URLSearchParams({ app: id, board: boardId, ...(assetId ? { asset: assetId } : {}), ...(name ? { name } : {}) });
}
