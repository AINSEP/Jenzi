/**
 * @file The registry plus the activation surface. The registry's enabled state is the SOURCE OF TRUTH
 * for any linked agent plugin (Tovu's model): the later bridge subscribes with `onActivationChange`
 * and mirrors into agent-plugins, and reads `isEnabled` / `enabledIds` at boot.
 */
import type { PluginRegistry } from './ports.ts';
import type { ActivationChange, InstalledPlugin, PluginPackage } from './types.ts';

export interface PluginsService {
  list(): Promise<readonly InstalledPlugin[]>;
  install(pkg: PluginPackage): Promise<InstalledPlugin>;
  enable(id: string): Promise<InstalledPlugin>;
  disable(id: string): Promise<InstalledPlugin>;
  remove(id: string): Promise<void>;
  /** Sync, from the cache loaded at creation and kept current by this service's own writes. */
  isEnabled(id: string): boolean;
  enabledIds(): readonly string[];
  /** Fires after an enable or disable that changed the state. Returns an unsubscribe. */
  onActivationChange(listener: (change: ActivationChange) => unknown): () => void;
  readonly registry: PluginRegistry;
}

/** @complexity O(n) plugins at creation (one list). */
export async function createPluginsService(required: {
  readonly registry: PluginRegistry;
  /** Hears a failure that must not stop the action it happened in. */
  readonly reportError?: (error: unknown) => void;
}): Promise<PluginsService> {
  const { registry, reportError = error => console.warn('[Jenzi] Could not turn off a plugin before removing it.', error) } = required;
  const enabled = new Set((await registry.list()).filter((plugin) => plugin.enabled).map((plugin) => plugin.id));
  const listeners = new Set<(change: ActivationChange) => unknown>();

  const emit = async (change: ActivationChange) => {
    await Promise.allSettled([...listeners].map(async listener => listener(change)));
  };
  async function setEnabled(id: string, next: boolean): Promise<InstalledPlugin> {
    const before = enabled.has(id);
    const plugin = await registry.setEnabled(id, next);
    if (next) enabled.add(id); else enabled.delete(id);
    if (before !== next) await emit({ id, enabled: next });
    return plugin;
  }
  return {
    registry,
    list: () => registry.list(),
    async install(pkg) {
      const plugin = await registry.install(pkg);
      if (plugin.enabled) {
        enabled.add(plugin.id);
        await emit({ id: plugin.id, enabled: true });
      }
      return plugin;
    },
    enable: (id) => setEnabled(id, true),
    disable: (id) => setEnabled(id, false),
    async remove(id) {
      // Off first: a linked agent plugin is found through this plugin's manifest, which removal deletes.
      if (enabled.has(id)) await setEnabled(id, false).catch(reportError);
      await registry.remove(id);
      if (enabled.delete(id)) await emit({ id, enabled: false });
    },
    isEnabled: (id) => enabled.has(id),
    enabledIds: () => [...enabled],
    onActivationChange(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
