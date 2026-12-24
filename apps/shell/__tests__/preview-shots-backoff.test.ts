import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { usePreviewShots } from '../src/composition/slices/preview-shots';
import { invoke } from '../src/shared/api';
import { subscribeWorkspace } from '../src/shared/workspace-events';

const effects = vi.hoisted(() => [] as (() => () => void)[]);
vi.mock('react', () => ({ useEffect: (effect: () => () => void) => { effects.push(effect); } }));
vi.mock('../src/shared/workspace-events', () => ({ subscribeWorkspace: vi.fn(() => () => {}) }));
vi.mock('../src/shared/api', () => ({ invoke: vi.fn(), shellWindowId: () => 'window-one' }));
vi.mock('../src/app/page-context', () => ({ readPageContext: () => ({ appId: '0f8fad5b-d9cb-469f-a165-70867728950e' }) }));

beforeEach(() => {
  vi.useFakeTimers();
  const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', { ...events, querySelectorAll: () => [] });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('an idle app page sends no screenshot requests', async () => {
  const poll = vi.mocked(invoke);
  poll.mockReset().mockResolvedValue(null as never);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  usePreviewShots(() => {}, () => () => {});
  const stop = effects.pop()!();
  try {
    await vi.advanceTimersByTimeAsync(5_000);
    expect(subscribeWorkspace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', topic: 'preview-shot', previewVisible: false }),
      expect.any(Function));
    expect(poll).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally { stop(); }
});
