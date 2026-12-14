import { syncProviderFaces, PROVIDER_LINK_ACTOR } from '@jini-ai/agent-plugins/site/provider-plugin-link';
import { AgentPluginError } from './errors.ts';
import { validateAgentPluginManifest } from './manifest.ts';
import type { AgentPluginRow, AgentPluginStore, AgentPluginsService, ProviderActivationPort } from './types.ts';
import { maxZipBytes, readZipText, zipSizeError } from './zip.ts';

export { PROVIDER_LINK_ACTOR };
export const ownerActor = 'owner';

function assertManifest(text: string | undefined) {
  let value: unknown;
  try { value = text === undefined ? undefined : JSON.parse(text); } catch { value = undefined; }
  const result = validateAgentPluginManifest(value);
  if (!result.ok) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', result.errors.join(' '));
}

const versionParts = (version: string | null) => (version ?? '').split(/[.+-]/).map(part => Number.parseInt(part, 10) || 0);
function newer(a: AgentPluginRow, b: AgentPluginRow) {
  // The copy that ships with Jenzi is the one the app loads; otherwise the higher version wins.
  if ((a.origin === 'bundled') !== (b.origin === 'bundled')) return a.origin === 'bundled';
  const [x, y] = [versionParts(a.version), versionParts(b.version)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** The store keeps every installed copy of a plugin; the page and the agent see one row per plugin. */
export function onePerPlugin(rows: readonly AgentPluginRow[]): AgentPluginRow[] {
  const chosen = new Map<string, AgentPluginRow>();
  for (const row of rows) {
    const current = chosen.get(row.pluginId);
    if (!current || newer(row, current)) chosen.set(row.pluginId, row);
  }
  return [...chosen.values()].sort((a, b) => a.pluginId.localeCompare(b.pluginId));
}

/**
 * The rules, over any store. A linked plugin is a face: the regular plugin's switch is the only switch,
 * the face mirrors it, and an attempt to flip the face is refused with AGENT_PLUGIN_LINKED.
 */
export function createAgentPluginsService({ store, providers, readFolderManifest }: {
  store: AgentPluginStore;
  providers: ProviderActivationPort;
  readFolderManifest?: (folder: string) => Promise<string | undefined>;
}): AgentPluginsService {
  async function find(pluginId: string): Promise<AgentPluginRow> {
    const row = onePerPlugin(await store.list()).find(item => item.pluginId === pluginId);
    if (!row) throw new AgentPluginError('AGENT_PLUGIN_NOT_INSTALLED', `No agent plugin named "${pluginId}" is installed.`);
    return row;
  }
  const service: AgentPluginsService = {
    list: async () => onePerPlugin(await store.list()),
    async installFolder(path) {
      const { readFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const text = await (readFolderManifest ?? (folder => readFile(join(folder, 'plugin.json'), 'utf8').catch(() => undefined)))(path);
      assertManifest(text);
      await store.installFolder(path);
      await service.syncLinked();
    },
    async installZip(bytes) {
      if (bytes.byteLength > maxZipBytes) throw zipSizeError();
      assertManifest(await readZipText(bytes, 'plugin.json').catch(() => undefined));
      await store.installZip(bytes);
      await service.syncLinked();
    },
    async setEnabled(pluginId, enabled) {
      const row = await find(pluginId);
      if (row.providerPlugin) throw new AgentPluginError('AGENT_PLUGIN_LINKED',
        `"${pluginId}" is the assistant face of the plugin "${row.providerPlugin}". Switch it on the Plugins screen.`);
      await store.setEnabled(pluginId, enabled, ownerActor);
    },
    async uninstall(pluginId) {
      const row = await find(pluginId);
      if (row.origin === 'bundled') throw new AgentPluginError('AGENT_PLUGIN_NOT_UNINSTALLABLE', `"${pluginId}" ships with Jenzi and cannot be removed.`);
      if (row.enabled) throw new AgentPluginError('AGENT_PLUGIN_ENABLED', `Turn "${pluginId}" off before removing it.`);
      await store.remove(pluginId);
    },
    async isLinked(pluginId) {
      return Boolean(onePerPlugin(await store.list()).find(item => item.pluginId === pluginId)?.providerPlugin);
    },
    async syncLinked() {
      const rows = await store.list();
      const links = new Map(rows.filter(row => row.providerPlugin).map(row => [row.pluginId, row.providerPlugin!] as const));
      return [...await syncProviderFaces({
        ports: {
          links: async () => links,
          isFaceActive: async ({ pluginId }) => (await store.list()).find(row => row.pluginId === pluginId)?.enabled ?? false,
          reconcileFace: async ({ pluginId, resolveEnabled }) => {
            if (store.reconcileLinked) return store.reconcileLinked(pluginId, resolveEnabled);
            const want = await resolveEnabled();
            const have = (await store.list()).find(row => row.pluginId === pluginId)?.enabled ?? false;
            if (want !== have) await store.setEnabled(pluginId, want, PROVIDER_LINK_ACTOR);
            return want;
          },
        },
        providerEnabled: ({ pluginId }) => providers.isEnabled(pluginId),
      })];
    },
  };
  return service;
}
