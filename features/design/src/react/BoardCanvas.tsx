import { createContext, useContext } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { SketchEditor, type SketchEditorDependencies } from '@jini-ai/canvas/sketch-editor';
import { realSketchEditorEngine } from '@jini-ai/canvas/adapters/excalidraw';
import type { DesignBoard, Screen } from '../contract';
import { boardHeaderHeight, useBoardEngine, type BoardEngineProps } from './hooks';
import { ScreenFrame } from './ScreenFrame';
import type { DesignTransport } from './ports';

type DesignSceneValue = { referenceImageUrl: DesignTransport['referenceImageUrl']; appId: string; board: DesignBoard; onBuild: (screen: Screen) => void; busy: boolean };
const DesignScene = createContext<DesignSceneValue | null>(null);

function BoardEngine(props: BoardEngineProps) {
  const scene = useContext(DesignScene);
  const board = scene?.board;
  const { cards, cardLayer, handleApi, positionCards, fit } = useBoardEngine({ board, props });
  return <>
    <Excalidraw {...props} autoFocus={false} viewModeEnabled excalidrawAPI={handleApi}
      renderTopRightUI={() => null} onScrollChange={positionCards}>{null}</Excalidraw>
    <div className="design-cards">
      <div className="design-card-layer" ref={cardLayer}>
        {scene && cards.map(card => <div className="design-card-position" key={card.id}
          style={{ left: card.x, top: card.y, width: card.width, height: card.height + boardHeaderHeight }}>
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
    <button className="jini-btn jini-btn-secondary design-fit" type="button" onClick={fit}>Fit board</button>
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
