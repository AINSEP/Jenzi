import { afterEach, expect, test, vi } from 'vitest';
import type { PreviewHost } from '../src/react/host.ts';
import { usePreviewErrors } from '../src/react/preview.hooks.ts';

const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);

vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
}));
vi.mock('@jini-ai/ui/admin-widgets', () => ({ useDebouncedHtmlPreview: vi.fn() }));

const scope = { id: 'app', viewId: 'view', leaseVersion: 1, revision: 'first', artifactKey: 'build-one', serverOrigin: undefined };
const report = { kind: 'error', message: 'Startup failed' };
const runtimeEvent = 'fixture:runtime';

function mount(reportError: PreviewHost['report'], reportFailure = vi.fn()) {
  const onReport = vi.fn();
  const messages = new EventTarget();
  vi.stubGlobal('window', messages);
  const host = { report: reportError, reportFailure, maxErrorLength: 1024, runtimeEvent } as unknown as PreviewHost;
  const frame = usePreviewErrors(scope, host, onReport);
  const source = {};
  frame.current = { contentWindow: source, closest: () => null } as unknown as HTMLIFrameElement;
  const cleanups = effects.splice(0).map(effect => effect());
  const emit = () => messages.dispatchEvent(Object.assign(new Event('message'), { source, data: { type: runtimeEvent, ...report } }));
  function unmount() {
    frame.current = null;
    for (const cleanup of cleanups) cleanup?.();
  }
  return { emit, unmount, onReport, reportFailure };
}

afterEach(() => vi.unstubAllGlobals());

test('retries a refused report once on the replacement lease and refreshes repair on acceptance', async () => {
  const send = vi.fn<PreviewHost['report']>()
    .mockResolvedValueOnce({ status: 'retry', leaseVersion: 2 })
    .mockResolvedValueOnce({ status: 'accepted' });
  const view = mount(send);
  view.emit();
  await vi.waitFor(() => expect(view.onReport).toHaveBeenCalledTimes(1));
  expect(send.mock.calls.map(([input]) => input.leaseVersion)).toEqual([1, 2]);
  expect(send.mock.calls.map(([input]) => input.artifactKey)).toEqual(['build-one', 'build-one']);
  expect(view.reportFailure).not.toHaveBeenCalled();
  view.unmount();
});

test('keeps a startup fault when the replacement lease is itself retired before delivery', async () => {
  const send = vi.fn<PreviewHost['report']>()
    .mockResolvedValueOnce({ status: 'retry', leaseVersion: 2 })
    .mockResolvedValueOnce({ status: 'retry', leaseVersion: 3 })
    .mockResolvedValueOnce({ status: 'accepted' });
  const view = mount(send);
  try {
    view.emit();
    await vi.waitFor(() => expect(view.onReport).toHaveBeenCalledOnce());
    expect(send.mock.calls.map(([input]) => input)).toEqual([1, 2, 3].map(leaseVersion => ({
      id: scope.id, viewId: scope.viewId, revision: scope.revision, artifactKey: scope.artifactKey, leaseVersion, report,
    })));
    expect(view.reportFailure).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});

test('stops when a lease refusal no longer advances the visible frame', async () => {
  const send = vi.fn<PreviewHost['report']>().mockResolvedValue({ status: 'retry', leaseVersion: 2 });
  const view = mount(send);
  try {
    view.emit();
    await vi.waitFor(() => expect(view.reportFailure).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledTimes(2);
    expect(view.onReport).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});

test('discards reports from a removed frame and logs the final failure of a live report', async () => {
  const replacement = { status: 'retry', leaseVersion: 2 } as const;
  const send = vi.fn<PreviewHost['report']>().mockResolvedValueOnce(replacement);
  const retired = mount(send);
  retired.emit();
  retired.unmount();
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  expect(retired.reportFailure).not.toHaveBeenCalled();

  send.mockClear().mockResolvedValueOnce(replacement).mockRejectedValueOnce(new Error('Report could not be sent'));
  const live = mount(send);
  live.emit();
  await vi.waitFor(() => expect(live.reportFailure).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledTimes(2);
  expect(live.onReport).not.toHaveBeenCalled();
  live.unmount();
});
