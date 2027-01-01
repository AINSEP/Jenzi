import { expect, it, vi } from 'vitest';

const capturePolicy = vi.hoisted(() => ({
  install: vi.fn<(callback: (details: { url: string }, done: (result: { cancel: boolean }) => void) => void) => void>(),
}));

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
  const isolated = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest: capturePolicy.install } };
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

it('allows secure outside requests from Expo web while blocking loopback', async () => {
  await renderBrowserPreview({ snapshot: Buffer.alloc(0), phoneHtml: '<div id="root">a</div>', signal } as
    Parameters<typeof renderBrowserPreview>[0]);
  const beforeRequest = capturePolicy.install.mock.lastCall![0];
  const check = (url: string, cancel: boolean) => {
    const result = vi.fn();
    beforeRequest({ url }, result);
    expect(result, url).toHaveBeenCalledWith({ cancel });
  };
  check('http://127.0.0.1:4000/fixture', true);
  check('https://127.0.0.1:4000/fixture', true);
  check('wss://localhost:4000/fixture', true);
  check('http://preview-network.example.test/fixture', true);
  check('https://preview-network.example.test/fixture', false);
  check('wss://preview-network.example.test/fixture', false);
});
