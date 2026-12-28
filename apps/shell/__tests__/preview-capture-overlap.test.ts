import { expect, it, vi } from 'vitest';

// A stand-in window: each capture owns one, so two apps can be captured at once.
vi.mock('electron', () => {
  const png = Buffer.from('png');
  class BrowserWindow {
    private destroyed = false;
    webContents = {
      setWindowOpenHandler() {}, on() {},
      loadURL: async () => {},
      executeJavaScript: async () => {},
      capturePage: async () => ({ isEmpty: () => false, toPNG: () => png }),
      mainFrame: { frames: [{ executeJavaScript: async () => true }] },
    };
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const isolated = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} } };
  return { BrowserWindow, session: { fromPartition: () => isolated } };
});

const { renderBrowserPreview } = await import('../composition/desktop/browser-capture.ts');
const signal = new AbortController().signal;
const snapshot = Buffer.from(JSON.stringify({ width: 100, height: 100, nodes: [[0, 'html', ''], [0, 'body', '']] }));

it('captures two web previews at the same time', async () => {
  const capture = () => renderBrowserPreview({ snapshot, signal } as Parameters<typeof renderBrowserPreview>[0]);
  const images = await Promise.all([capture(), capture()]);
  expect(images.map(String)).toEqual(['png', 'png']);
});

it('captures two phone previews at the same time', async () => {
  const capture = () => renderBrowserPreview({ snapshot: Buffer.alloc(0), phoneHtml: '<div id="root">a</div>', signal } as
    Parameters<typeof renderBrowserPreview>[0]);
  const images = await Promise.all([capture(), capture()]);
  expect(images.map(String)).toEqual(['png', 'png']);
});
