import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { useAppNav } from '../src/composition/app-nav/hooks';

it.each([false, true])('handles an App click before the first list arrives with saved selection %s', hasSelection => {
  const navigate = vi.fn();
  const view = hookView(() => useAppNav({
    apps: [], loading: true, activeApp: undefined, pathname: '/', route: '/', navigate, hasSelection,
  }), createElement, createRoot, flushSync);
  flushSync(() => view.read().selectTab('app'));
  if (hasSelection) {
    expect(navigate).not.toHaveBeenCalled();
    expect(view.read().tab).toBe('app');
  } else {
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/apps');
  }
});
