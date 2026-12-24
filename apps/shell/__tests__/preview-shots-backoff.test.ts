import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { usePreviewShots } from '../src/composition/slices/preview-shots';
import { invoke } from '../src/shared/api';
import { subscribeWorkspace } from '../src/shared/workspace-events';

const effects = vi.hoisted(() => [] as (() => () => void)[]);
const page = vi.hoisted(() => ({ appId: undefined as string | undefined, changed: () => {} }));
vi.mock('react', () => ({ useEffect: (effect: () => () => void) => { effects.push(effect); } }));
vi.mock('../src/shared/workspace-events', () => ({ subscribeWorkspace: vi.fn(() => () => {}) }));
vi.mock('../src/shared/api', () => ({ invoke: vi.fn(), shellWindowId: () => 'window-one' }));
vi.mock('../src/app/page-context', () => ({
  readPageContext: () => ({ appId: page.appId }),
  watchPageApp: (changed: () => void) => { page.changed = changed; return () => {}; },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {});
  vi.mocked(subscribeWorkspace).mockClear();
  page.appId = '0f8fad5b-d9cb-469f-a165-70867728950e';
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('an idle app page sends no screenshot requests', async () => {
  const poll = vi.mocked(invoke);
  poll.mockReset().mockResolvedValue(null as never);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  usePreviewShots(() => {});
  const stop = effects.pop()!();
  try {
    await vi.advanceTimersByTimeAsync(5_000);
    expect(subscribeWorkspace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', topic: 'preview-shot' }),
      expect.any(Function));
    expect(poll).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally { stop(); }
});

test('a page opened by app name offers screenshots once its app is known', async () => {
  page.appId = 'album-covers';
  usePreviewShots(() => {});
  const stop = effects.pop()!();
  try {
    expect(subscribeWorkspace).not.toHaveBeenCalled();
    page.appId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    page.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(subscribeWorkspace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: page.appId, topic: 'preview-shot' }), expect.any(Function));
  } finally { stop(); }
});
