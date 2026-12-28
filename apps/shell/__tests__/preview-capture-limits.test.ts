import { afterEach, expect, it, vi } from 'vitest';
import { previewSnapshot } from '../src/shared/preview-snapshot.mjs';

vi.mock('electron', () => {
  class BrowserWindow {
    webContents = { setWindowOpenHandler() {}, on() {}, loadURL: async () => {}, executeJavaScript: async () => {},
      capturePage: async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('png') }) };
    isDestroyed() { return false; }
    destroy() {}
  }
  const isolated = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} } };
  return { BrowserWindow, session: { fromPartition: () => isolated } };
});

const { renderBrowserPreview } = await import('../composition/desktop/browser-capture.ts');

afterEach(() => vi.unstubAllGlobals());

it('renders a snapshot of over 10,000 nodes and 4,000 px', async () => {
  const nodes = [[-1, 'html', ''], [0, 'body', ''], ...Array.from({ length: 10_001 }, () => [1, '#text', 'a'])];
  const snapshot = Buffer.from(JSON.stringify({ width: 5000, height: 6000, nodes }));
  const image = await renderBrowserPreview({ snapshot, signal: new AbortController().signal } as Parameters<typeof renderBrowserPreview>[0]);
  expect(String(image)).toBe('png');
});

it('snapshots over 10,000 nodes and a canvas over 4,000 px', () => {
  class Node { static TEXT_NODE = 3; nodeType = 1; textContent = 'a'; childNodes: Node[] = []; }
  class Element extends Node {
    scrollLeft = 0; scrollTop = 0;
    constructor(public localName: string) { super(); }
    matches() { return false; }
    getBoundingClientRect() { return { width: 5000, height: 6000 }; }
  }
  class HTMLCanvasElement extends Element {}
  class Absent {}
  const text = Object.assign(new Node(), { nodeType: 3 });
  const body = new Element('body');
  body.childNodes = [new HTMLCanvasElement('canvas'), ...Array<Node>(10_001).fill(text)];
  const canvas = { width: 0, height: 0, getContext: () => null, toDataURL: () => 'data:' };
  vi.stubGlobal('Node', Node);
  vi.stubGlobal('Element', Element);
  vi.stubGlobal('HTMLCanvasElement', HTMLCanvasElement);
  for (const name of ['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLImageElement']) vi.stubGlobal(name, Absent);
  vi.stubGlobal('document', { documentElement: new Element('html'), body, createElement: () => canvas });
  vi.stubGlobal('getComputedStyle', () => ({ display: 'block', getPropertyValue: () => '' }));
  expect(previewSnapshot().length).toBeGreaterThan(10_000);
  expect([canvas.width, canvas.height]).toEqual([5000, 6000]);
});
