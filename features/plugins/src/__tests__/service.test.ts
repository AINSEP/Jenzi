import { describe, expect, it } from 'vitest';
import { createMemoryPluginRegistry, createPluginsService } from '../index.ts';
import { samplePackage } from '../testing/index.ts';

describe('activation surface (source of truth for linked agent plugins)', () => {
  it('fires on enabled install and on disable, with the plugin id', async () => {
    const service = await createPluginsService({ registry: createMemoryPluginRegistry() });
    const events: unknown[] = [];
    service.onActivationChange((event) => events.push(event));
    await service.install(samplePackage());
    expect(events).toEqual([{ id: 'hello-widget', enabled: true }]);
    await service.enable('hello-widget');
    await service.disable('hello-widget');
    expect(events).toEqual([{ id: 'hello-widget', enabled: true }, { id: 'hello-widget', enabled: false }]);
  });
  it('does not fire when the state does not change, and stops after unsubscribe', async () => {
    const service = await createPluginsService({ registry: createMemoryPluginRegistry() });
    const events: unknown[] = [];
    const off = service.onActivationChange((event) => events.push(event));
    await service.install(samplePackage());
    await service.disable('hello-widget');
    await service.enable('hello-widget');
    await service.enable('hello-widget');
    off();
    await service.disable('hello-widget');
    expect(events).toEqual([
      { id: 'hello-widget', enabled: true },
      { id: 'hello-widget', enabled: false },
      { id: 'hello-widget', enabled: true },
    ]);
  });
  it('isEnabled and enabledIds read the registry, including state from before boot', async () => {
    const registry = createMemoryPluginRegistry();
    await registry.install(samplePackage());
    await registry.setEnabled('hello-widget', true);
    const service = await createPluginsService({ registry });
    expect(service.isEnabled('hello-widget')).toBe(true);
    expect(service.isEnabled('missing')).toBe(false);
    expect(service.enabledIds()).toEqual(['hello-widget']);
    await service.disable('hello-widget');
    expect(service.isEnabled('hello-widget')).toBe(false);
  });
  it('a listener that throws does not block the others or the change', async () => {
    const service = await createPluginsService({ registry: createMemoryPluginRegistry() });
    const seen: string[] = [];
    service.onActivationChange(() => { throw new Error('boom'); });
    service.onActivationChange((event) => seen.push(event.id));
    await service.install(samplePackage());
    await service.enable('hello-widget');
    expect(seen).toEqual(['hello-widget']);
    expect(service.isEnabled('hello-widget')).toBe(true);
  });
});
