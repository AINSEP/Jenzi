import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { useBackendStatus } from '../src/react/hooks';
import type { AppBackendStatus } from '../src/index';

test('the local data link appears only after enable succeeds and goes away on stop', async () => {
  let state: AppBackendStatus['state'] = 'disabled';
  const controls = {
    status: async () => ({ id: 'notes', state }),
    enable: vi.fn(async () => { state = 'ready'; }).mockRejectedValueOnce(new Error('Disk busy')),
    stop: async () => { state = 'stopped'; },
    open: async () => '/notes/data',
  };
  const page = hookView(() => useBackendStatus({ appId: 'notes', section: 'data', controls }), createElement, createRoot, flushSync);
  await vi.waitFor(() => expect(page.read().busy).toBe(false));
  page.read().change();
  await vi.waitFor(() => expect(page.read().failure).toBeDefined());
  expect(page.read().href).toBeUndefined();
  page.read().retry();
  await vi.waitFor(() => expect(page.read().status?.state).toBe('disabled'));
  page.read().change();
  await vi.waitFor(() => expect(page.read().href).toBe('/notes/data'));
  page.read().change();
  await vi.waitFor(() => expect(page.read().status?.state).toBe('stopped'));
  expect(page.read().href).toBeUndefined();
});
