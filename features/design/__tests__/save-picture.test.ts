import { expect, test, vi } from 'vitest';
import { triggerBrowserDownload } from '@jini-ai/ui';
import { downloadScreenPicture, pictureFilename, pictureScale } from '../src/react/hooks';

vi.mock('@excalidraw/excalidraw', () => ({}));
vi.mock('@jini-ai/canvas/adapters/excalidraw', () => ({ createExcalidrawBoardScene: () => ({}) }));
vi.mock('@jini-ai/canvas/adapters/browser-capture', () => ({}));
vi.mock('@jini-ai/ui', () => ({ triggerBrowserDownload: vi.fn() }));

test('names the PNG after the screen and falls back when no safe name remains', () => {
  expect(pictureFilename('  Café: Checkout/2?*  ')).toBe('Café Checkout2.png');
  expect(pictureFilename('..<>|\\\n')).toBe('screen.png');
});

test('doubles the resolution only within both capture limits', () => {
  expect(pictureScale(1280, 3125)).toBe(2);
  expect(pictureScale(1280, 3126)).toBe(1);
  expect(pictureScale(390, 4096)).toBe(2);
  expect(pictureScale(390, 4097)).toBe(1);
});

test('reports a truncated picture without downloading it', () => {
  const notice = downloadScreenPicture('Checkout', {
    bytes: new Uint8Array(), mime: 'image/png', width: 390, height: 8192,
    geometry: { x: 0, y: 0, width: 390, height: 8192, scale: 1, truncated: true },
  });
  expect(notice).toContain('too large to save in full');
  expect(triggerBrowserDownload).not.toHaveBeenCalled();
});
