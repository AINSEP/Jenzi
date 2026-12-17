/**
 * @file The zod-checked tool catalog: one tool per Plugins-page button (list, install, enable,
 * disable, remove), so the UI and the AI do exactly the same things. No transport here; the app's
 * one dispatcher mounts `tools` and calls `call`.
 */
import { z } from 'zod';
import { PluginError, type PluginErrorCode } from './errors.ts';
import { pluginIdSchema } from './manifest.ts';
import { confirmedPluginUpload } from './upload.ts';
import type { PluginsService } from './service.ts';
import type { InstalledPlugin, PluginPackage } from './types.ts';

export interface PluginSummary { readonly id: string; readonly name: string; readonly version: string; readonly enabled: boolean; readonly description?: string; readonly surfaces: readonly { id: string; title: string }[]; readonly agentPlugin?: string }
export type ToolResult = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: { readonly code: PluginErrorCode; readonly message: string } };

export interface PluginTool {
  readonly name: string;
  readonly description: string;
  readonly input: z.ZodType;
  /** JSON Schema of `input` for the AI side. */
  readonly inputSchema: Record<string, unknown>;
}

const summarize = (plugin: InstalledPlugin): PluginSummary => ({ id: plugin.id, name: plugin.name, version: plugin.version, enabled: plugin.enabled, surfaces: plugin.surfaces.map(({ id, title }) => ({ id, title })), ...(plugin.description === undefined ? {} : { description: plugin.description }), ...(plugin.agentPlugin === undefined ? {} : { agentPlugin: plugin.agentPlugin }) });

const idInput = z.object({ id: pluginIdSchema }).strict();
const definitions = [
  { name: 'plugins_list', description: 'List installed plugins with their on/off state.', input: z.object({}).strict() },
  { name: 'plugins_install', description: 'Install a plugin from a folder that contains jenzi.plugin.json. It starts switched off.', input: z.object({ path: z.string().min(1).max(1024) }).strict() },
  { name: 'plugins_enable', description: 'Switch an installed plugin on.', input: idInput, inputExample: { id: 'example-plugin' } },
  { name: 'plugins_disable', description: 'Switch an installed plugin off.', input: idInput, inputExample: { id: 'example-plugin' } },
  { name: 'plugins_remove', description: 'Remove a switched-off plugin and its files.', input: idInput, inputExample: { id: 'example-plugin' } },
] as const;

export type PluginToolName = typeof definitions[number]["name"];

const jsonSchema = (schema: z.ZodType): Record<string, unknown> => z.toJSONSchema(schema) as Record<string, unknown>;

export const pluginToolCatalog = definitions.map(definition => ({ ...definition, inputSchema: jsonSchema(definition.input) }));

/** @param deps.readPackage - reads a folder path into a package (`readPluginFolder` on desktop). */
export function createPluginTools(deps: { readonly service: PluginsService; readonly readPackage: (path: string) => Promise<PluginPackage> }) {
  const { service } = deps;
  const tools: readonly PluginTool[] = pluginToolCatalog;
  const runners: Record<string, (input: any) => Promise<unknown>> = {
    plugins_list: async () => ({ plugins: (await service.list()).map(summarize) }),
    plugins_install: async ({ path }: { path: string }) => {
      let pkg: PluginPackage;
      try { pkg = await deps.readPackage(path); }
      catch (error) { if (error instanceof PluginError) throw error; throw new PluginError('install-failed', 'That folder could not be read.'); }
      return summarize(await service.install(pkg));
    },
    plugins_enable: async ({ id }: { id: string }) => summarize(await service.enable(id)),
    plugins_disable: async ({ id }: { id: string }) => summarize(await service.disable(id)),
    plugins_remove: async ({ id }: { id: string }) => { await service.remove(id); return { id, removed: true }; },
  };
  /** Validates `raw` against the tool's schema, then runs it. Never throws. */
  async function call(name: string, raw: unknown): Promise<ToolResult> {
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === undefined) return { ok: false, error: { code: 'unknown-tool', message: `No tool '${name}'.` } };
    const parsed = tool.input.safeParse(raw);
    if (!parsed.success) return { ok: false, error: { code: 'invalid-input', message: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ') } };
    try { return { ok: true, value: await runners[name]!(parsed.data) }; }
    catch (error) {
      if (error instanceof PluginError) return { ok: false, error: { code: error.code, message: error.message } };
      return { ok: false, error: { code: 'install-failed', message: 'The plugin action failed.' } };
    }
  }
  // The browser picker supplies bytes after owner review. Keep the delegated
  // tool's existing folder-only schema and the same disabled registry install.
  return { tools, call, installUpload: async (input: unknown) => summarize(await service.install(confirmedPluginUpload(input))) };
}
