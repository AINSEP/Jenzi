import { isDeployedApiHostname } from '@jini-ai/core/net';
import { BrowserWindow, session } from 'electron';

const width = 390;
const height = 844;

/**
 * Render the isolated phone document with secure outside requests in a separate partition.
 * The owner preload, profile, popups and native permissions stay outside the capture.
 * A stalled app loses its window after ten seconds.
 */
export async function capturePhone(html: string, screen?: string) {
  if (typeof html !== 'string' || html.length > 8_000_000 ||
    (screen !== undefined && (typeof screen !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(screen)))) {
    throw new Error('Invalid phone capture.');
  }
  const isolated = session.fromPartition('jenzi-phone-capture', { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest(({ url }, done) => {
    const target = new URL(url);
    const outside = (target.protocol === 'https:' || target.protocol === 'wss:') && isDeployedApiHostname(target);
    done({ cancel: !outside && target.protocol !== 'data:' && target.protocol !== 'about:' });
  });
  const window = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false,
    webPreferences: { session: isolated, nodeIntegration: false, sandbox: true, contextIsolation: true,
      webSecurity: true, disableDialogs: true, backgroundThrottling: false } });
  const contents = window.webContents;
  const expire = setTimeout(() => { if (!window.isDestroyed()) window.destroy(); }, 10_000);
  try {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-frame-navigate', event => {
      if (event.url === 'about:srcdoc' || event.url === 'about:blank') return;
      // Keep the generated app in its own srcdoc. Its nested frames may load HTTPS.
      if (!event.frame?.parent?.parent || !event.url.startsWith('https:')) event.preventDefault();
    });
    // Only a fixed host is loaded. The app runs as a sandboxed srcdoc with an opaque origin.
    await contents.loadURL('data:text/html,' + encodeURIComponent(
      '<!doctype html><style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts"></iframe>'));
    await contents.executeJavaScript(`document.querySelector('iframe').srcdoc = ${JSON.stringify(html)}; void 0`);
    const selector = screen ? '[data-jenzi-screen="' + screen + '"]' : '#root';
    for (const until = Date.now() + 6000; Date.now() < until;) {
      const frame = contents.mainFrame.frames[0];
      if (frame && await frame.executeJavaScript(`(() => {
        const view = document.querySelector(${JSON.stringify(selector)});
        return Boolean(view?.childNodes.length && view.getClientRects().length && getComputedStyle(view).visibility === 'visible');
      })()`).catch(() => false)) {
        await frame.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        const image = await contents.capturePage({ x: 0, y: 0, width, height }, { stayHidden: true });
        if (image.isEmpty()) throw new Error('Expo web produced no image.');
        return image.toPNG({ scaleFactor: 1 });
      }
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw new Error('The Expo web screen did not render.');
  } finally {
    clearTimeout(expire);
    if (!window.isDestroyed()) window.destroy();
  }
}
