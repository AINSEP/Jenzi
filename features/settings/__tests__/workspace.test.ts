import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { useInterfaceSettings } from '../src/react/hooks';

test('tab wrapping and chat button choices survive reopening together', () => {
  const saved = new Map();
  vi.stubGlobal('localStorage', { getItem: saved.get.bind(saved), setItem: saved.set.bind(saved) });
  const page = () => hookView(useInterfaceSettings, createElement, createRoot, flushSync);
  const first = page();
  flushSync(() => {
    first.read().toggleHideChatFabWhileOpen();
    first.read().toggleWrapTabs();
  });
  expect(page().read()).toMatchObject({ hideChatFabWhileOpen: true, wrapTabs: false });
  expect(document.documentElement.dataset.jenziWrapTabs).toBe('false');
});

test('a failed preference write still applies the choice in this window', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('Full'); } });
  const page = hookView(useInterfaceSettings, createElement, createRoot, flushSync);
  flushSync(() => page.read().toggleWrapTabs());
  expect(page.read().wrapTabs).toBe(false);
  expect(document.documentElement.dataset.jenziWrapTabs).toBe('false');
});
