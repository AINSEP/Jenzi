import { captureTileHeight, frames, type Screen } from '../contract';
import { screenDocument } from './ScreenFrame';

async function withScreen<T>(screen: Screen, signal: AbortSignal, run: (doc: Document, contentHeight: number) => Promise<T> | T) {
  signal.throwIfAborted();
  const { width, height, maxHeight } = frames[screen.frame];
  const iframe = document.createElement('iframe');
  // The host can measure this copy, but its HTML cannot run scripts or
  // navigate. The on-board copy has the stricter opaque-origin sandbox.
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', left: '-20000px', top: '0', width: width + 'px',
    height: height + 'px', border: '0', pointerEvents: 'none' });
  iframe.srcdoc = screenDocument(screen.html, screen.resources);
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      iframe.addEventListener('load', () => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, { once: true });
      document.body.append(iframe);
    });
    signal.throwIfAborted();
    const doc = iframe.contentDocument;
    if (!doc?.body) throw new Error('Could not open the screen document.');
    if (screen.resources) {
      await doc.fonts.ready;
      signal.throwIfAborted();
    }
    const contentHeight = Math.min(maxHeight, Math.max(height, doc.body.scrollHeight, doc.documentElement.scrollHeight));
    return await run(doc, contentHeight);
  } finally { iframe.remove(); }
}

export function measureScreen(screen: Screen, signal: AbortSignal) {
  return withScreen(screen, signal, (_doc, height) => height);
}

export async function captureScreen(screen: Screen, signal: AbortSignal) {
  const { default: html2canvas } = await import('html2canvas-pro');
  return withScreen(screen, signal, async (doc, contentHeight) => {
    const { width, height } = frames[screen.frame];
    const canvas = await html2canvas(doc.body, {
      width, height: contentHeight, windowWidth: width, windowHeight: height, scale: 1, signal,
      logging: false, allowTaint: false, useCORS: false,
      // No user resources are relative. Keep the library’s internal clone
      // separate from the srcdoc above, omit its CSP meta and discard the
      // synthetic base the library adds to its own (not the screen) DOM.
      iframeContainer: document.body,
      ignoreElements: node => node.tagName === 'META',
      onclone: clone => { clone.querySelectorAll('base').forEach(node => node.remove()); },
    });
    const tiles: string[] = [];
    for (let y = 0; y < contentHeight; y += captureTileHeight) {
      const tile = document.createElement('canvas');
      tile.width = width;
      tile.height = Math.min(captureTileHeight, contentHeight - y);
      const ctx = tile.getContext('2d');
      if (!ctx) throw new Error('No 2D image renderer.');
      ctx.drawImage(canvas, 0, y, width, tile.height, 0, 0, width, tile.height);
      tiles.push(tile.toDataURL('image/png').split(',')[1]);
    }
    return { contentHeight, tiles };
  });
}
