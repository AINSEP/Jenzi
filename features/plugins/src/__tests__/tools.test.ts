import { describe, expect, it } from 'vitest';
import { createMemoryPluginRegistry, createPluginsService, createPluginTools } from '../index.ts';
import { samplePackage } from '../testing/index.ts';

async function setup() {
  const service = await createPluginsService({ registry: createMemoryPluginRegistry() });
  const tools = createPluginTools({ service, readPackage: async (path) => { if (path !== '/plugins/hello') throw new Error('no folder'); return samplePackage(); } });
  return { service, tools };
}

describe('plugin tool catalog (UI/AI parity)', () => {
  it('has one tool per button', async () => {
    const { tools } = await setup();
    expect(tools.tools.map((tool) => tool.name)).toEqual(['plugins_list', 'plugins_install', 'plugins_enable', 'plugins_disable', 'plugins_remove']);
  });
  it('runs install, enable, list, disable, remove end to end', async () => {
    const { tools, service } = await setup();
    expect(await tools.call('plugins_install', { path: '/plugins/hello' })).toMatchObject({ ok: true, value: { id: 'hello-widget', enabled: true } });
    expect(await tools.call('plugins_enable', { id: 'hello-widget' })).toMatchObject({ ok: true, value: { enabled: true, changed: false } });
    expect(service.isEnabled('hello-widget')).toBe(true);
    expect(await tools.call('plugins_list', {})).toMatchObject({ ok: true, value: { plugins: [{ id: 'hello-widget', enabled: true }] } });
    expect(await tools.call('plugins_disable', { id: 'hello-widget' })).toMatchObject({ ok: true, value: { enabled: false } });
    expect(await tools.call('plugins_enable', { id: 'hello-widget' })).toMatchObject({ value: { changed: true } });
    expect(await tools.call('plugins_remove', { id: 'hello-widget' })).toMatchObject({ ok: true });
  });
  it('rejects bad input without touching the service', async () => {
    const { tools, service } = await setup();
    for (const [name, input] of [
      ['plugins_install', {}], ['plugins_install', { path: '' }], ['plugins_install', { path: 5 }],
      ['plugins_enable', { id: 'Bad_Id' }], ['plugins_disable', {}], ['plugins_remove', { id: '../x' }],
      ['plugins_list', { extra: 1 }], ['plugins_enable', { id: 'ok-id', extra: true }],
    ] as const) {
      expect(await tools.call(name, input)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    }
    expect(await service.list()).toEqual([]);
  });
  it('reports an unknown tool and a failing folder as errors, not throws', async () => {
    const { tools } = await setup();
    expect(await tools.call('plugins_nope', {})).toMatchObject({ ok: false, error: { code: 'unknown-tool' } });
    expect(await tools.call('plugins_install', { path: '/missing' })).toMatchObject({ ok: false, error: { code: 'install-failed' } });
  });
  it('exposes JSON schemas for the AI side', async () => {
    const { tools } = await setup();
    const install = tools.tools.find((tool) => tool.name === 'plugins_install');
    expect(install?.inputSchema).toMatchObject({ type: 'object', required: ['path'] });
  });
});
