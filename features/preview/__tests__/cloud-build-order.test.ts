import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { setImmediate } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { useCloudBuild } from '../src/react/hooks';
import type { PreviewHost } from '../src/react/host';

test.each(['success', 'error'])('an old initial %s cannot replace a new launch', async outcome => {
  const initial = Promise.withResolvers<Awaited<ReturnType<PreviewHost['cloudBuildStatus']>>>();
  const latest = { buildId: 'new', url: 'new', startedAt: 'today', installUrl: 'download' };
  const host = { cloudBuildStatus: () => initial.promise, cloudBuildUsage: async () => ({ used: 0, hasTests: true }),
    startCloudBuild: async () => latest } as unknown as PreviewHost;
  let state!: ReturnType<typeof useCloudBuild>;
  function Probe() {
    state = useCloudBuild({ host, app: { id: 'app', name: 'App', platform: 'expo' } });
    return null;
  }
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: { nodeType: 9, addEventListener() {} }, addEventListener() {} } as never);
  try {
    flushSync(() => root.render(createElement(Probe)));
    await state.ask();
    await setImmediate();
    await state.start();
    await setImmediate();
    expect(state.build).toEqual(latest);
    if (outcome === 'error') initial.reject(new Error('old'));
    else initial.resolve({ ...latest, started: true, buildId: 'old' });
    await setImmediate();
    await setImmediate();
    expect(state.error).toBe('');
    expect(state.build).toEqual(latest);
  } finally { root.unmount(); await setImmediate(); await setImmediate(); vi.unstubAllGlobals(); }
});
