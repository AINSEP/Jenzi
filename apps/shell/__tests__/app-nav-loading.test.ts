import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { hookContainer } from '../../../development/testing/hook-view';
import { useAppNav } from '../src/composition/app-nav/hooks';

it.each([false, true])('handles an App click before the first list arrives with saved selection %s', async hasSelection => {
  const navigate = vi.fn();
  let nav!: ReturnType<typeof useAppNav>;
  function Probe() {
    nav = useAppNav({
      apps: [], loading: true, activeApp: undefined, pathname: '/', route: '/', navigate, hasSelection,
    });
    return null;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(hookContainer());
  try {
    await act(() => root.render(createElement(Probe)));
    await act(() => nav.selectTab('app'));
    if (hasSelection) {
      expect(navigate).not.toHaveBeenCalled();
      expect(nav.tab).toBe('app');
    } else {
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/apps');
    }
  } finally {
    await act(() => root.unmount());
  }
});
