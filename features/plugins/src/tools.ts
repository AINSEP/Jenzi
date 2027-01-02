/**
 * @file The zod-checked tool catalog: one tool per Plugins-page button (list, install, enable,
 * disable, remove), so the UI and the AI do exactly the same things. No transport here; the app's
 * one dispatcher mounts `tools` and calls `call`.
 */
import { z } from 'zod';
import { PluginError, type PluginErrorCode } from './errors.ts';
import { pluginIdSchema, validatePackage, type ParsedManifest } from './manifest.ts';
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
  {
    name: 'plugins_list',
    description:
      'List all installed Jenzi HTML/JS plugins and whether each is enabled.\n' +
      'Use when: the user asks which plugins are installed, enabled, or which plugin IDs or surfaces exist.\n' +
      'Don\'t use when: looking for Agent plugin skill packages — use agent_plugins.list instead; for standalone skills — use skills.list instead; for hosted MCP servers — use external_mcp_list instead.\n' +
      'Arguments: None (empty object only).\n' +
      'Returns: { plugins: Array<{ id, name, version, enabled, surfaces: Array<{ id, title }>, description?, agentPlugin? }> }. Use id in plugins_enable, plugins_disable, or plugins_remove.\n' +
      'Side effects: None; read-only and does not modify plugin files or state.\n' +
      'Fails when: unexpected arguments are passed (invalid-input), or storage cannot be read (install-failed).\n' +
      'Keywords: plugins, installed add-ons, extensions. Example requests: "What plugins do I have installed?"; "Show me which plugins are turned on".',
    input: z.object({}).strict(),
  },
  {
    name: 'plugins_install',
    description:
      'Install a Jenzi HTML/JS plugin from a local folder containing jenzi.plugin.json.\n' +
      'Use when: the user wants to install a local Jenzi plugin folder into this profile.\n' +
      'Don\'t use when: installing an Agent plugin skill package from a folder or ZIP — use agent_plugins.install instead; for a GitHub standalone skill — use skills_install_github instead; for a remote MCP server — use external_mcp_save instead.\n' +
      'Arguments: path (required string, 1–1024 chars): local folder path containing jenzi.plugin.json.\n' +
      'Returns: PluginSummary { id, name, version, enabled, surfaces, description?, agentPlugin? } with enabled set to true.\n' +
      'Side effects: In chat, asks the owner before installing. Copies validated plugin files into Jenzi\'s plugin store and records the installation without executing plugin code.\n' +
      'Fails when: path is missing/invalid or extra keys are sent (invalid-input), jenzi.plugin.json is invalid (invalid-manifest), files escape or are missing (path-escape, missing-file), a plugin with the same id already exists (conflict), or the folder cannot be read (install-failed).\n' +
      'Keywords: install plugin, add extension, load local plugin. Example requests: "Install the plugin from this folder"; "Add my custom plugin from disk".',
    input: z.object({ path: z.string().min(1).max(1024) }).strict(),
  },
  {
    name: 'plugins_enable',
    description:
      'Turn an installed Jenzi HTML/JS plugin on.\n' +
      'Use when: the person\'s current request plainly needs an installed plugin that is off, or they ask for one. Then say you switched it on and that they can switch it off; its tools are ready from their next message.\n' +
      'Don\'t use when: turning a plugin off — use plugins_disable instead; for an unlinked Agent plugin — use agent_plugins.enable instead; for a standalone skill — use skills.set_enabled instead.\n' +
      'Arguments: id (required string): installed plugin ID obtained from plugins_list.\n' +
      'Returns: Updated PluginSummary { id, name, version, enabled: true, surfaces, description?, agentPlugin? } plus changed (false when it was already on).\n' +
      'Side effects: Marks the plugin enabled in SQLite and notifies activation listeners (including any linked Agent plugin face); does not reinstall or edit plugin files.\n' +
      'Fails when: id is missing or malformed (invalid-input), no plugin with that id is installed (not-found), or activation fails unexpectedly (install-failed).\n' +
      'Keywords: enable plugin, turn on add-on, activate plugin. Example requests: "Turn on my installed plugin"; "Enable this plugin for me".',
    input: idInput,
    inputExample: { id: 'example-plugin' },
  },
  {
    name: 'plugins_disable',
    description:
      'Turn an installed Jenzi HTML/JS plugin off without deleting its files.\n' +
      'Use when: the user wants to deactivate a plugin temporarily or disable it before calling plugins_remove.\n' +
      'Don\'t use when: permanently deleting a plugin\'s installed files — use plugins_remove instead; for an unlinked Agent plugin — use agent_plugins.disable instead; for a standalone skill — use skills.set_enabled instead.\n' +
      'Arguments: id (required string): installed plugin ID obtained from plugins_list.\n' +
      'Returns: Updated PluginSummary { id, name, version, enabled: false, surfaces, description?, agentPlugin? }.\n' +
      'Side effects: Marks the plugin disabled in SQLite and notifies activation listeners (including any linked Agent plugin face); does not delete installed plugin files.\n' +
      'Fails when: id is missing or malformed (invalid-input), no plugin with that id is installed (not-found), or deactivation fails unexpectedly (install-failed).\n' +
      'Keywords: disable plugin, turn off add-on, pause plugin. Example requests: "Turn off this plugin"; "Disable my plugin without deleting it".',
    input: idInput,
    inputExample: { id: 'example-plugin' },
  },
  {
    name: 'plugins_remove',
    description:
      'Remove an installed Jenzi HTML/JS plugin and delete its files.\n' +
      'Use when: the user wants to permanently uninstall an installed plugin from this profile.\n' +
      'Don\'t use when: only turning a plugin off — use plugins_disable instead; for an Agent plugin — use agent_plugins.uninstall instead; for a standalone skill — use skills.remove instead.\n' +
      'Arguments: id (required string): installed plugin ID obtained from plugins_list.\n' +
      'Returns: { id, removed: true }.\n' +
      'Side effects: Deletes the plugin\'s activation record and installed copy from Jenzi\'s store (after owner confirmation in the shell); does not touch the original source folder.\n' +
      'Fails when: id is missing or malformed (invalid-input), no plugin with that id is installed (not-found), or removal fails unexpectedly (install-failed).\n' +
      'Keywords: remove plugin, uninstall add-on, delete plugin. Example requests: "Uninstall this plugin"; "Delete the plugin I turned off".',
    input: idInput,
    inputExample: { id: 'example-plugin' },
  },
] as const;

export type PluginToolName = typeof definitions[number]["name"];

const jsonSchema = (schema: z.ZodType): Record<string, unknown> => z.toJSONSchema(schema) as Record<string, unknown>;

export const pluginToolCatalog = definitions.map(definition => ({ ...definition, inputSchema: jsonSchema(definition.input) }));

/** @param deps.readPackage - reads a folder path into a package (`readPluginFolder` on desktop). */
export function createPluginTools(deps: { readonly service: PluginsService; readonly readPackage: (path: string) => Promise<PluginPackage> }) {
  const { service } = deps;
  const tools: readonly PluginTool[] = pluginToolCatalog;
  async function installFolder({ path }: { path: string }, review?: (manifest: ParsedManifest) => Promise<void>) {
    let pkg: PluginPackage;
    try { pkg = await deps.readPackage(path); }
    catch (error) { if (error instanceof PluginError) throw error; throw new PluginError('install-failed', 'That folder could not be read.'); }
    // Refuse an unusable plugin before asking the owner about it.
    const { manifest } = validatePackage(pkg);
    if (review) await review(manifest);
    return summarize(await service.install(pkg));
  }
  const runners: Record<string, (input: any) => Promise<unknown>> = {
    plugins_list: async () => ({ plugins: (await service.list()).map(summarize) }),
    plugins_install: installFolder,
    plugins_enable: async ({ id }: { id: string }) => {
      const wasOn = service.isEnabled(id);
      return { ...summarize(await service.enable(id)), changed: !wasOn };
    },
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
  // tool's existing folder-only schema and the same registry install.
  return { tools, call, installFolder, installUpload: async (input: unknown) => summarize(await service.install(confirmedPluginUpload(input))) };
}
