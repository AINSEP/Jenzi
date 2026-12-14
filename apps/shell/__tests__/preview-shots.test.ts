import { expect, test, vi } from 'vitest';
import { previewShotCycle } from '../src/composition/slices/preview-shots';

const frame = { app: 'app-one', rect: { x: 10, y: 20, width: 400, height: 700 } };
const png = new Uint8Array([137, 80, 78, 71]);

test('does nothing while no preview is on screen, so it never polls', async () => {
  const poll = vi.fn();
  expect(await previewShotCycle({ frame: () => undefined, poll, capture: undefined, send: vi.fn(), busy: false })).toBe(false);
  expect(poll).not.toHaveBeenCalled();
});

test('takes the shot of the preview frame and sends the PNG', async () => {
  const send = vi.fn(async () => {});
  const capture = vi.fn(async () => png);
  const poll = vi.fn(async () => ({ requestId: 'req-1' }));
  expect(await previewShotCycle({ frame: () => frame, poll, capture, send, busy: false })).toBe(true);
  expect(poll).toHaveBeenCalledWith('app-one', false);
  expect(capture).toHaveBeenCalledWith(frame.rect);
  expect(send).toHaveBeenCalledWith('req-1', { png });
});

test('says plainly when this window cannot take screenshots', async () => {
  const send = vi.fn(async () => {});
  await previewShotCycle({ frame: () => frame, poll: async () => ({ requestId: 'req-2' }), capture: undefined, send, busy: false });
  expect(send).toHaveBeenCalledWith('req-2', { failed: expect.stringMatching(/desktop app/) });
});

test('reports a capture error instead of leaving the agent waiting', async () => {
  const send = vi.fn(async () => {});
  await previewShotCycle({ frame: () => frame, poll: async () => ({ requestId: 'req-3' }),
    capture: async () => { throw new Error('window hidden'); }, send, busy: false });
  expect(send).toHaveBeenCalledWith('req-3', { failed: 'window hidden' });
});
