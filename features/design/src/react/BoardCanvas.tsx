import type { ReactNode } from 'react';
import '@excalidraw/excalidraw/index.css';
import { BoardCanvas as JiniBoardCanvas, type BoardDocumentPort, type BoardSceneElement } from '@jini-ai/canvas/board';
import { frames, referenceSize, type DesignBoard } from '../contract';
import { useBoardCanvas, type DesignCanvasHost } from './hooks';
import { ScreenFrame, screenDocument } from './ScreenFrame';
import type { DesignTransport } from './ports';

// The editor sizes each card to its board size. Cards render at natural size and scale to fit.
function Card({ element, width, children }: { element: BoardSceneElement; width: number; children: ReactNode }) {
  const scale = element.width / width;
  return <div className="design-card" style={{ width, height: element.height / scale, transform: `scale(${scale})` }}>{children}</div>;
}

export function BoardCanvas({ board, canvas, referenceImageUrl }: {
  board: DesignBoard; canvas: DesignCanvasHost; referenceImageUrl: DesignTransport['referenceImageUrl'];
}) {
  const view = useBoardCanvas(board, canvas);
  const documents: BoardDocumentPort = {
    resolveDocument: ({ screen }) => screenDocument(screen.html, board.screens.find(row => row.id === screen.id)?.resources),
    renderScreen: ({ screen, element }) => {
      const row = board.screens.find(item => item.id === screen.id);
      return row ? <Card element={element} width={frames[row.frame].width}><ScreenFrame screen={row} /></Card> : null;
    },
    renderImage: ({ element }) => {
      const asset = board.assets.find(item => item.id === element.id);
      if (!asset) return null;
      const size = referenceSize(asset);
      return <Card element={element} width={size.width}>
        <article className="design-screen design-image">
          <header><strong>{asset.name}</strong><span>Reference</span></header>
          <img alt={asset.name} width={size.width} height={size.height} draggable={false}
            src={referenceImageUrl(canvas.appId, board.id, asset.id)} />
        </article>
      </Card>;
    },
  };
  return <div className="dash-panel design-canvas" ref={view.frame}>
    <JiniBoardCanvas key={view.key} className="design-board" board={view.initial} mode="editable" store={view.store} scene={view.scene}
      documents={documents} onSelection={view.onSelection} onSaveFailure={view.onSaveFailure} placeImage={view.placeImage} />
    <div className="design-zoom" role="group" aria-label="Board zoom">
      <button className="jini-btn jini-btn-secondary" type="button" aria-label="Zoom out" title="Zoom out" onClick={() => view.zoom('out')}>−</button>
      <button className="jini-btn jini-btn-secondary" type="button" aria-label="Zoom in" title="Zoom in" onClick={() => view.zoom('in')}>+</button>
      <button className="jini-btn jini-btn-secondary design-fit" type="button" onClick={view.fit}>Fit board</button>
    </div>
  </div>;
}

