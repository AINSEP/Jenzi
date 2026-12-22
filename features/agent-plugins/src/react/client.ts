import type { AgentPluginToolRow } from '../tools.ts';
import type { AgentPluginFile, AgentPluginFileInput, AgentPluginsClient } from '../types.ts';

type Operations = {
  'agent_plugins.list': { input: Record<string, never>; output: AgentPluginToolRow[] };
  'agent_plugins.read_file': { input: AgentPluginFileInput; output: AgentPluginFile };
  'agent_plugins.install': { input: { path: string } | { zipBase64: string }; output: AgentPluginToolRow[] };
  'agent_plugins.enable': { input: { id: string }; output: AgentPluginToolRow };
  'agent_plugins.disable': { input: { id: string }; output: AgentPluginToolRow };
  'agent_plugins.uninstall': { input: { id: string }; output: { removed: string } };
};
type Invoke = <K extends keyof Operations>(tool: K, input: Operations[K]['input']) => Promise<Operations[K]['output']>;

/** The page uses the same dispatcher as chat. */
export function createInvokeClient(invoke: Invoke): AgentPluginsClient {
  return {
    async list() {
      const rows = await invoke('agent_plugins.list', {});
      return rows.map(({ id, name, version, description, skillDetails, enabled, origin, files, archiveDigest, keywords, mcpServerIds, providerPlugin }) =>
        ({ pluginId: id, displayName: name, version, description, skills: skillDetails, enabled, origin, files, archiveDigest, keywords, mcpServerIds, providerPlugin }));
    },
    readFile: (id, file, archiveDigest) => invoke('agent_plugins.read_file', { id, file, archiveDigest }),
    async installFolder(path) { await invoke('agent_plugins.install', { path }); },
    async installZip(_name, bytes) {
      let binary = '';
      for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      await invoke('agent_plugins.install', { zipBase64: btoa(binary) });
    },
    async setEnabled(id, enabled) { await invoke(enabled ? 'agent_plugins.enable' : 'agent_plugins.disable', { id }); },
    async uninstall(id) { await invoke('agent_plugins.uninstall', { id }); },
  };
}
