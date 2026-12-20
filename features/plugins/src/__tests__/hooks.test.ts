import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createPluginsController, usePlugins, type PluginsClient, type PluginListItem } from '../react/hooks.ts';

function fakeClient(initial: PluginListItem[] = []) {
  const plugins = [...initial];
  const calls: string[] = [];
  const client: PluginsClient = {
    list: async () => plugins.map((plugin) => ({ ...plugin })),
    install: async (path) => { calls.push(`install:${path}`); if (path === '/bad') throw Object.assign(new Error('Manifest is invalid'), { code: 'invalid-manifest' }); plugins.push({ id: 'hello-widget', name: 'Hello', version: '1.0.0', enabled: true }); },
    setEnabled: async (id, enabled) => { calls.push(`${enabled ? 'enable' : 'disable'}:${id}`); const index = plugins.findIndex((item) => item.id === id); plugins[index] = { ...plugins[index]!, enabled }; },
    remove: async (id) => { calls.push(`remove:${id}`); if (plugins.find((item) => item.id === id)?.enabled) throw Object.assign(new Error('Turn it off first'), { code: 'enabled' }); plugins.splice(plugins.findIndex((item) => item.id === id), 1); },
  };
  return { client, calls };
}

describe('plugins controller (all React state lives in hooks.ts)', () => {
  it('loads, installs, toggles and removes through the client, refreshing after each', async () => {
    const { client, calls } = fakeClient();
    const controller = createPluginsController({ client });
    expect(controller.getSnapshot().status).toBe('idle');
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({ status: 'ready', plugins: [] });
    await controller.install('/plugins/hello');
    expect(controller.getSnapshot().plugins).toEqual([expect.objectContaining({ id: 'hello-widget', enabled: true })]);
    await controller.toggle('hello-widget');
    expect(controller.getSnapshot().plugins[0]?.enabled).toBe(false);
    await controller.toggle('hello-widget');
    expect(controller.getSnapshot().plugins[0]?.enabled).toBe(true);
    await controller.remove('hello-widget');
    expect(controller.getSnapshot().error).toBe('Turn it off first');
    await controller.toggle('hello-widget');
    await controller.remove('hello-widget');
    expect(controller.getSnapshot()).toMatchObject({ plugins: [], error: null });
    expect(calls).toEqual(['install:/plugins/hello', 'disable:hello-widget', 'enable:hello-widget', 'remove:hello-widget', 'disable:hello-widget', 'remove:hello-widget']);
  });
  it('surfaces an install error and clears it on the next success', async () => {
    const { client } = fakeClient();
    const controller = createPluginsController({ client });
    await controller.install('/bad');
    expect(controller.getSnapshot().error).toBe('Manifest is invalid');
    await controller.install('/plugins/hello');
    expect(controller.getSnapshot().error).toBeNull();
  });
  it('notifies subscribers and marks the busy id during a toggle', async () => {
    const { client } = fakeClient([{ id: 'hello-widget', name: 'Hello', version: '1.0.0', enabled: false }]);
    const controller = createPluginsController({ client });
    await controller.refresh();
    const busy: Array<string | null> = [];
    controller.subscribe(() => busy.push(controller.getSnapshot().busyId));
    await controller.toggle('hello-widget');
    expect(busy).toContain('hello-widget');
    expect(controller.getSnapshot().busyId).toBeNull();
  });
  it('usePlugins renders the idle snapshot (hook is a thin subscription)', () => {
    const { client } = fakeClient();
    const controller = createPluginsController({ client });
    function Probe() { return createElement('p', null, usePlugins(controller).status); }
    expect(renderToString(createElement(Probe))).toContain('idle');
  });
});
