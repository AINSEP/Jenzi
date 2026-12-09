import { PluginError } from './errors.ts';
import { validatePackage } from './manifest.ts';
import type { PluginRegistry } from './ports.ts';
import type { InstalledPlugin } from './types.ts';

/** In-memory registry double; same contract as the persistent adapter. */
export function createMemoryPluginRegistry(options: { readonly now?: () => Date } = {}): PluginRegistry {
  const now = options.now ?? (() => new Date());
  const plugins = new Map<string, { record: InstalledPlugin; files: Readonly<Record<string, string>> }>();
  const need = (id: string) => {
    const entry = plugins.get(id);
    if (entry === undefined) throw new PluginError('not-found', `No plugin '${id}'.`);
    return entry;
  };
  return {
    async list() { return [...plugins.values()].map((entry) => entry.record); },
    async get(id) { return plugins.get(id)?.record; },
    async install(pkg) {
      const { manifest, files } = validatePackage(pkg);
      if (plugins.has(manifest.id)) throw new PluginError('conflict', `A plugin with id '${manifest.id}' is already installed.`);
      const record: InstalledPlugin = { ...manifest, enabled: false, installedAt: now().toISOString() };
      plugins.set(manifest.id, { record, files });
      return record;
    },
    async setEnabled(id, enabled) {
      const entry = need(id);
      entry.record = { ...entry.record, enabled };
      return entry.record;
    },
    async remove(id) {
      if (need(id).record.enabled) throw new PluginError('enabled', `Turn '${id}' off before removing it.`);
      plugins.delete(id);
    },
    async readFile(id, path) { return plugins.get(id)?.files[path]; },
  };
}
