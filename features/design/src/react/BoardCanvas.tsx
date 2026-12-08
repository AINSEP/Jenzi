import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Excalidraw, CaptureUpdateAction, FONT_FAMILY, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { SketchEditor, type ExcalidrawImperativeAPI, type SketchEditorDependencies } from '@jini-ai/canvas/sketch-editor';
import { realSketchEditorEngine } from '@jini-ai/canvas/adapters/excalidraw';
import { frames, referenceSize, type DesignBoard, type Screen } from '../contract';
import { ScreenFrame } from './ScreenFrame';
import type { DesignTransport } from './ports';

const headerHeight = 32;
type ElementInput = NonNullable<Parameters<typeof convertToExcalidrawElements>[0]>[number];
type EngineProps = ComponentProps<typeof Excalidraw>;
type DesignSceneValue = { referenceImageUrl: DesignTransport['referenceImageUrl']; appId: string; board: DesignBoard; onBuild: (screen: Screen) => void; busy: boolean };
const DesignScene = createContext<DesignSceneValue | null>(null);

function BoardEngine(props: EngineProps) {
  const scene = useContext(DesignScene);
  const board = scene?.board;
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
      type: 'rectangle', id, x, y, width, height: height + headerHeight, strokeColor: 'transparent',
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
  const positionCards = useCallback<NonNullable<EngineProps['onScrollChange']>>((scrollX, scrollY, zoom) => {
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
  return <>
    <Excalidraw {...props} autoFocus={false} viewModeEnabled excalidrawAPI={handleApi}
      renderTopRightUI={() => null} onScrollChange={positionCards}>{null}</Excalidraw>
    <div className="design-cards">
      <div className="design-card-layer" ref={cardLayer}>
        {scene && cards.map(card => <div className="design-card-position" key={card.id}
          style={{ left: card.x, top: card.y, width: card.width, height: card.height + headerHeight }}>
          {'screen' in card
            ? <ScreenFrame screen={card.screen} onBuild={scene.onBuild} busy={scene.busy} />
            : <article className="design-screen design-image">
              <header><strong>{card.asset.name}</strong><span>Reference</span></header>
              <img alt={card.asset.name} width={card.width} height={card.height}
                src={scene.referenceImageUrl(scene.appId, scene.board.id, card.asset.id)} draggable={false} />
            </article>}
        </div>)}
      </div>
    </div>
    <button className="jini-btn jini-btn-secondary design-fit" type="button" onClick={() => api?.scrollToContent(elements, { fitToContent: true })}>Fit board</button>
  </>;
}

const dependencies: SketchEditorDependencies = { engine: { ...realSketchEditorEngine, Excalidraw: BoardEngine } };
const emptyScene = { elements: [], appState: {}, files: {} };
export function BoardCanvas({ appId, board, onBuild, busy, referenceImageUrl }: DesignSceneValue) {
  return <div className="dash-panel design-canvas">
    <DesignScene.Provider value={{ appId, board, onBuild, busy, referenceImageUrl }}>
      <SketchEditor scene={emptyScene} fileName={board.id} onSceneChange={() => {}} onSave={() => {}} dependencies={dependencies} />
    </DesignScene.Provider>
  </div>;
}
