import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { Excalidraw, CaptureUpdateAction, FONT_FAMILY, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { SketchEditor, realSketchEditorEngine, type ExcalidrawImperativeAPI, type SketchEditorDependencies } from '@jini-ai/ui/sketch-editor';
import { frames, referencePath, referenceSize, type DesignBoard, type Screen } from '../../shared/design';
import { ScreenFrame } from './ScreenFrame';

const headerHeight = 32;
type ElementInput = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];
type DesignSceneValue = { appId: string; board: DesignBoard; onBuild: (screen: Screen) => void; busy: boolean };
const DesignScene = createContext<DesignSceneValue | null>(null);
const link = (id: string) => 'about:blank#' + id;

function EmbeddedEngine(props: ComponentProps<typeof Excalidraw>) {
  const scene = useContext(DesignScene);
  const board = scene?.board;
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [initialFit, setInitialFit] = useState(false);
  const elements = useMemo(() => {
    const source: ElementInput[] = (board?.screens ?? []).map(screen => ({
      type: 'rectangle', id: screen.id, x: screen.x, y: screen.y,
      width: frames[screen.frame].width, height: screen.contentHeight + headerHeight, strokeColor: 'transparent',
    }));
    for (const asset of board?.assets ?? []) {
      const { width, height } = referenceSize(asset);
      source.push({ type: 'rectangle', id: asset.id, x: asset.x, y: asset.y, width, height: height + headerHeight, strokeColor: 'transparent' });
    }
    for (const { id, kind, text, x, y, appearance } of board?.sketch ?? []) {
      if (kind === 'note') source.push({ type: 'text', id, x, y, text: text || 'Note',
        ...(appearance === 'section-heading' ? { fontFamily: FONT_FAMILY.Helvetica, fontSize: 34 } : { fontSize: 26 }) });
      if (kind === 'arrow') source.push({ type: 'arrow', id, x, y, points: [[0, 0], [140, 60]], endArrowhead: 'arrow' });
      if (kind === 'box') source.push({ type: 'rectangle', id, x, y, width: 160, height: 100 });
    }
    const embeds = new Set([...(board?.screens ?? []), ...(board?.assets ?? [])].map(item => item.id));
    // Conversion supplies the standard size/rotation/style fields on a
    // rectangle. Excalidraw's converter passes iframe-like inputs through.
    return convertToExcalidrawElements(source, { regenerateIds: false }).map(element =>
      embeds.has(element.id) ? { ...element, type: 'embeddable' as const, link: link(element.id) } : element);
  }, [board]);
  const handleApi = useCallback((value: ExcalidrawImperativeAPI) => {
    setApi(value);
    props.excalidrawAPI?.(value);
  }, [props.excalidrawAPI]);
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
  return <>
    <Excalidraw {...props} autoFocus={false} viewModeEnabled excalidrawAPI={handleApi}
      renderTopRightUI={() => null}
      validateEmbeddable={(url) => [...(board?.screens ?? []), ...(board?.assets ?? [])].some(item => url === link(item.id))}
      renderEmbeddable={(element) => {
        const screen = board?.screens.find(screen => screen.id === element.id);
        if (screen && scene) return <ScreenFrame screen={screen} onBuild={scene.onBuild} busy={scene.busy} />;
        const asset = board?.assets.find(item => item.id === element.id);
        if (!asset || !scene) return null;
        const { width, height } = referenceSize(asset);
        return <article className="design-screen design-image">
          <header><strong>{asset.name}</strong><span>Reference</span></header>
          <img alt={asset.name} width={width} height={height} src={referencePath(scene.appId, scene.board.id, asset.id)} draggable={false} />
        </article>;
      }}>{null}</Excalidraw>
    <button className="jini-btn jini-btn-secondary design-fit" type="button" onClick={() => api?.scrollToContent(elements, { fitToContent: true })}>Fit board</button>
  </>;
}

const dependencies: SketchEditorDependencies = { engine: { ...realSketchEditorEngine, Excalidraw: EmbeddedEngine } };
const emptyScene = { elements: [], appState: {}, files: {} };
export function BoardCanvas({ appId, board, onBuild, busy }: DesignSceneValue) {
  return <div className="dash-panel design-canvas">
    <DesignScene.Provider value={{ appId, board, onBuild, busy }}>
      <SketchEditor scene={emptyScene} fileName={board.id} onSceneChange={() => {}} onSave={() => {}} dependencies={dependencies} />
    </DesignScene.Provider>
  </div>;
}
