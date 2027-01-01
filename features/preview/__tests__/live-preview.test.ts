import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { useLivePreview, usePreviewErrors } from '../src/react/preview.hooks';
import type { PreviewHost } from '../src/react/host';

function build(key: string, leaseVersion = 1) {
  return { artifact: { key, revision: key, webUrl: 'https://preview.invalid/' + key }, leaseVersion };
}

function workspace(render: PreviewHost['render']) {
  let id = 'first';
  let revision = 1;
  const viewId = crypto.randomUUID();
  const shown = vi.fn(async () => ({}));
  const report = vi.fn(async () => ({ status: 'accepted' }));
  const host = { render, shown, report, maxErrorLength: 1024, runtimeEvent: 'report',
    renderFailure: () => 'Preview unavailable' } as unknown as PreviewHost;
  const crashed = vi.fn();
  const view = hookView(() => {
    const preview = useLivePreview(id, { viewId, revision, sourceChange: undefined }, host);
    const frame = usePreviewErrors(preview.reportScope, host, crashed);
    return { ...preview, frame };
  }, createElement, createRoot, flushSync);
  return {
    ...view, shown, report, crashed,
    rebuild(next = id) { id = next; revision++; view.render(); },
  };
}

test('a running frame reports its crash against the right build and restarts with fresh content', async () => {
  const render = vi.fn<PreviewHost['render']>().mockResolvedValueOnce(build('original')).mockResolvedValueOnce(build('fixed', 2));
  const view = workspace(render);
  await vi.waitFor(() => expect(view.read().shown?.version).toBe(1));
  const source = {};
  view.read().frame.current = { contentWindow: source, closest: () => null } as unknown as HTMLIFrameElement;
  window.dispatchEvent(Object.assign(new Event('message'), { source, data: { type: 'report', kind: 'error', message: 'Render failed' } }));
  await vi.waitFor(() => expect(view.crashed).toHaveBeenCalledOnce());
  expect(view.report).toHaveBeenCalledWith(expect.objectContaining({
    id: 'first', artifactKey: 'original', report: expect.objectContaining({ message: 'Render failed' }),
  }));
  view.rebuild();
  await vi.waitFor(() => expect(view.read().shown?.version).toBe(2));
  expect(view.read().artifact).toEqual(build('fixed').artifact);
});

test('retry after a lost preview service clears the connection error', async () => {
  const render = vi.fn<PreviewHost['render']>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(build('back'));
  const view = workspace(render);
  await vi.waitFor(() => expect(view.read().error).toBe('Preview unavailable'));
  flushSync(() => view.read().retry!());
  await vi.waitFor(() => expect(view.read().artifact?.key).toBe('back'));
  expect(view.read().error).toBeUndefined();
  expect(view.read().retry).toBeUndefined();
});

test('a failed build shows the source error and recovers on the next edit', async () => {
  const render = vi.fn<PreviewHost['render']>().mockResolvedValueOnce({ artifact: null, error: 'Missing export' })
    .mockResolvedValueOnce(build('edited'));
  const view = workspace(render);
  await vi.waitFor(() => expect(view.read().error).toBe('Missing export'));
  expect(view.read().artifact).toBeNull();
  expect(view.read().retry).toBeUndefined();
  view.rebuild();
  await vi.waitFor(() => expect(view.read().artifact?.key).toBe('edited'));
  expect(view.read().error).toBeUndefined();
});

test('a build finishing after an app switch never replaces or publishes over the new app', async () => {
  const old = Promise.withResolvers<ReturnType<typeof build>>();
  const render = vi.fn<PreviewHost['render']>(async id => id === 'first' ? old.promise : build('second'));
  const view = workspace(render);
  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
  view.rebuild('second');
  await vi.waitFor(() => expect(view.read().shown?.version).toBe(1));
  old.resolve(build('first', 2));
  await new Promise(resolve => setImmediate(resolve));
  expect(view.read().artifact?.key).toBe('second');
  expect(view.shown.mock.calls).toMatchObject([[{ id: 'second', leaseVersion: 1 }]]);
});
