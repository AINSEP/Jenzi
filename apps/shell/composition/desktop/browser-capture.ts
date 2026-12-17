import { BrowserWindow, session } from 'electron';
import { capturePhone } from './phone-capture.ts';
import type { PreviewRenderer } from '../../server/composition/slices/trash.ts';

const host = 'data:text/html,' + encodeURIComponent(`<!doctype html>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <body></body>`);
let capturing = false;

/** Runs in a fresh isolated document. No snapshot string is parsed as markup, a selector or script. */
async function paintSnapshot(encoded: string) {
  const json = new TextDecoder().decode(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
  const { nodes } = JSON.parse(json);
  const elements: HTMLElement[] = [];
  const scrolled: [HTMLElement, number, number][] = [];
  const safe = new Set(['div', 'span', 'p', 'br', 'hr', 'ul', 'li', 'ol', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th']);
  const images: Promise<void>[] = [];
  function create(tag: string, value: unknown) {
    if (tag === 'canvas' || tag === 'img') {
      const image = new Image();
      if (typeof value === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(value)) {
        image.src = value;
        images.push(image.decode());
      }
      return image;
    }
    const element = document.createElement(safe.has(tag) ? tag : 'div');
    if (typeof value === 'string') element.textContent = value;
    return element;
  }
  for (const [index, row] of nodes.entries()) {
    const [parent, tag, style, value, left, top] = row;
    if (tag === '#text') {
      elements[parent].appendChild(document.createTextNode(style));
      continue;
    }
    const element = index === 0 ? document.documentElement : index === 1 ? document.body : create(tag, value);
    if (index > 1) elements[parent].appendChild(element);
    elements[index] = element;
    element.style.cssText = style;
    if (top || left) scrolled.push([element, left, top]);
  }
  await Promise.all(images);
  for (const [element, left, top] of scrolled) element.scrollTo({ left, top, behavior: 'instant' });
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function isolatedWindow(width: number, height: number) {
  const isolated = session.fromPartition('jenzi-browser-capture', { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest((details, done) => done({ cancel: details.url !== host &&
    !(details.resourceType === 'image' && details.url.startsWith('data:image/png;base64,')) }));
  const window = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false,
    webPreferences: { session: isolated, nodeIntegration: false, sandbox: true, contextIsolation: true,
      webSecurity: true, disableDialogs: true, backgroundThrottling: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-frame-navigate', event => event.preventDefault());
  return window;
}

/** A browser can supply bounded drawing data for its claimed web preview only.
 * Phone captures use the server's Expo build in the existing phone sandbox. */
export const renderBrowserPreview: PreviewRenderer = async ({ snapshot, phoneHtml, screen, signal }) => {
  signal.throwIfAborted();
  if (phoneHtml) {
    if (snapshot.length) throw new Error('Invalid phone capture.');
    return capturePhone(phoneHtml, screen);
  }
  if (capturing) throw new Error('Another preview capture is in progress.');
  const { width, height, nodes } = JSON.parse(snapshot.toString('utf8'));
  if (![width, height].every(size => Number.isInteger(size) && size > 1 && size <= 4000) ||
      !Array.isArray(nodes) || nodes.length > 10000 || nodes[0]?.[1] !== 'html' || nodes[1]?.[1] !== 'body') {
    throw new Error('Invalid browser preview.');
  }
  const window = isolatedWindow(width, height);
  capturing = true;
  const destroy = () => { if (!window.isDestroyed()) window.destroy(); };
  const expire = setTimeout(destroy, 10_000);
  signal.addEventListener('abort', destroy, { once: true });
  try {
    const contents = window.webContents;
    await contents.loadURL(host);
    // Only a fixed function and base64 data enter the isolated world. No app code runs here.
    await contents.executeJavaScript(`(${paintSnapshot.toString()})('${snapshot.toString('base64')}')`);
    const image = await contents.capturePage({ x: 0, y: 0, width, height }, { stayHidden: true });
    if (image.isEmpty()) throw new Error('Empty preview.');
    return image.toPNG({ scaleFactor: 1 });
  } catch {
    throw new Error('The browser preview could not be captured.');
  } finally {
    clearTimeout(expire);
    signal.removeEventListener('abort', destroy);
    destroy();
    capturing = false;
  }
};
