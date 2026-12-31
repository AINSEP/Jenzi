import { createSqlitePluginRegistry, createPluginsService, createPluginSurfaceHost, createPluginTools, PluginError, pluginToolCatalog, readPluginFolder,
  type PluginToolName } from '@jenzi/plugins';
import type { CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import type { ToolEffect } from '../../../src/shared/engine-policy.ts';

export type PluginsToolId = PluginToolName extends `plugins_${infer Action}` ? `plugins.${Action}` : never;
const toShellId = (name: PluginToolName) => name.replace('_', '.') as PluginsToolId;
const names = new Map(pluginToolCatalog.map(tool => [toShellId(tool.name), tool.name]));
export const isPluginsTool = (tool: unknown): tool is PluginsToolId => typeof tool === 'string' && names.has(tool as PluginsToolId);
export const pluginsEffects = {
  'plugins.list': ['read'], 'plugins.install': ['write'], 'plugins.enable': ['write'],
  'plugins.disable': ['write'], 'plugins.remove': ['delete'],
} as const satisfies Record<PluginsToolId, readonly ToolEffect[]>;

export const pluginsCapabilities = Object.fromEntries(pluginToolCatalog.map(tool => {
  const { name, description, inputSchema } = tool;
  const id = toShellId(name);
  const { properties, required } = inputSchema as unknown as CapabilityInputSchema;
  return [id, { description, risk: id === 'plugins.list' ? 'read' : 'write', properties, required, inputExample: 'inputExample' in tool ? tool.inputExample : undefined }] as const;
})) as Record<PluginsToolId, { description: string; risk: 'read' | 'write'; inputExample?: { id: string } } & Omit<CapabilityInputSchema, 'type'>>;

export type PluginSurfaceHandlers = Parameters<typeof createPluginSurfaceHost>[0]['handlers'];
export async function bindPlugins(dataDir: string, handlers?: PluginSurfaceHandlers, reportError?: (error: unknown, step?: string) => void,
  observability?: import('@jini-ai/core/contracts/storage').NativeSqliteObservability) {
  const registry = await createSqlitePluginRegistry({ dataDir, observability,
    reportError: reportError && (error => reportError(error, 'Import saved plugin settings')) });
  const service = await createPluginsService({ registry, reportError }).catch(error => { registry.close(); throw error; });
  const tools = createPluginTools({ service, readPackage: readPluginFolder });
  return {
    service,
    installUpload: tools.installUpload,
    installFolder: tools.installFolder,
    close: registry.close,
    surfaces: createPluginSurfaceHost({ service, mountPath: '/api/plugin-assets', handlers }),
    async dispatch(tool: PluginsToolId, input: Record<string, unknown>) {
      const result = await tools.call(names.get(tool)!, input);
      if (!result.ok) throw new PluginError(result.error.code, result.error.message);
      return result.value;
    },
    async removeConfirmation(id: unknown) {
      if (typeof id !== 'string') return;
      const plugin = await registry.get(id);
      if (!plugin) return;
      return { title: 'Remove this plugin?', description: 'Its installed files will be deleted. You can install it again from its original folder.', danger: true,
        details: [{ label: 'Plugin', value: `${plugin.name} ${plugin.version}` }] };
    },
  };
}
