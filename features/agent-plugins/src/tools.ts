import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isAgentPluginName } from '@jini-ai/agent-plugins/lifecycle';
import { ToolInputError } from '@jini-ai/core';
import { AgentPluginError } from './errors.ts';
import { maxZipBytes, readLocalZip, zipSizeError } from './zip.ts';
import type { AgentPluginFile, AgentPluginFileInput, AgentPluginInstallReview, AgentPluginRow, AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginsService } from './types.ts';

export type AgentPluginToolId = keyof typeof agentPluginCapabilities;
type Effect = 'read' | 'write' | 'delete';

const appId = { type: 'string', description: 'Optional Jenzi app ID. With it, this action concerns only that app’s assistant.' } as const;
const pluginId = { type: 'string', description: 'The plugin id from agent_plugins.list.' } as const;

/** Every Agent plugins button has exactly one of these. The app mounts them on its single tool dispatcher. */
export const agentPluginCapabilities = {
  'agent_plugins.list': {
    description:
      'List all installed Agent plugins (Agent Plugins Specification skill packages) and their status.\n' +
      'Use when: the user asks which Agent plugins or bundled/owner skill packages are installed, enabled, or linked to regular plugins.\n' +
      'Don\'t use when: listing HTML/JS UI plugins — use plugins.list instead; listing standalone GitHub skills — use skills.list instead; reading a skill\'s guidance text — use agent_plugins.read_skill instead.\n' +
      'Arguments: optional appId to include enabledInApp, the switch for that app. The global enabled flag still applies.\n' +
      'Returns: Array of rows { id, name, version, description, skills, enabled, origin, files, archiveDigest, keywords, mcpServerIds, skillDetails, providerPlugin?, enabledInApp? }. Use id and skills in agent_plugins.read_skill, agent_plugins.enable, agent_plugins.disable, or agent_plugins.uninstall.\n' +
      'Side effects: None; read-only and never exposes store filesystem paths.\n' +
      'Fails when: the local Agent plugin store cannot be read.\n' +
      'Keywords: agent plugins, skill packages, assistant extensions. Example requests: "Which agent plugins are installed?"; "Show my available skill packs and whether they are on".',
    risk: 'read', properties: { appId },
  },
  'agent_plugins.read_skill': {
    description:
      'Read local guidance text from an installed Agent plugin skill.\n' +
      'Use when: you need the SKILL.md instructions or a supporting text file from an installed Agent plugin listed by agent_plugins.list.\n' +
      'Don\'t use when: inspecting files of a standalone GitHub skill — use skills.files instead; listing available Agent plugins — use agent_plugins.list instead.\n' +
      'Arguments: id (required string, from agent_plugins.list); skill (optional string, up to 256 chars — declared skill name, omit for default skill); file (optional string, up to 4096 chars — relative path inside the skill folder, omit to read SKILL.md).\n' +
      'Returns: AgentPluginSkillContent containing the requested local text file content and metadata.\n' +
      'Side effects: None; read-only and never executes plugin code.\n' +
      'Fails when: id is not a valid plugin ID (ToolInputError), skill or file is empty/oversized (AGENT_PLUGIN_INVALID_MANIFEST), or the installed plugin or skill cannot be found (ToolInputError).\n' +
      'Keywords: read plugin skill, skill instructions, plugin guidance. Example requests: "Read the instructions from my design agent plugin"; "Open the guide inside that skill pack".',
    risk: 'read', required: ['id'], inputExample: { id: 'ui-ux-design' }, properties: { id: pluginId,
      skill: { type: 'string', description: 'A declared skill name. Omit to read the default skill.' },
      file: { type: 'string', description: 'A supporting text file relative to the skill folder. Omit to read SKILL.md.' } },
  },
  'agent_plugins.read_file': {
    description:
      'Read one file of an installed Agent plugin package.\n' +
      'Use when: the user asks what a file in an Agent plugin contains, including plugin.json or a file outside its skills.\n' +
      'Don\'t use when: loading a skill\'s instructions — use agent_plugins.read_skill instead; listing a plugin\'s files — use agent_plugins.list instead.\n' +
      'Arguments: id (required string, from agent_plugins.list); file (required string, up to 4096 chars — a path from that row\'s files); archiveDigest (optional string — the row\'s archiveDigest, when more than one version is installed).\n' +
      'Returns: { relativePath, sizeBytes, content, omitted }. content is null when omitted is binary, too-large, symlink or unreadable.\n' +
      'Side effects: None; read-only and never executes plugin code.\n' +
      'Fails when: the plugin is not installed, the file is not one of its files, or its folder cannot be read (ToolInputError).\n' +
      'Keywords: view plugin file, open package file, plugin source. Example requests: "Show me plugin.json in that agent plugin"; "What is in this skill pack\'s script?".',
    risk: 'read', required: ['id', 'file'], inputExample: { id: 'ui-ux-design', file: 'plugin.json' }, properties: { id: pluginId,
      file: { type: 'string', description: 'A file path from the plugin\'s row in agent_plugins.list.' },
      archiveDigest: { type: 'string', description: 'The row\'s archiveDigest. Omit to read the first installed version.' } },
  },
  'agent_plugins.install': {
    description:
      'Install an Agent plugin from a local folder or .zip archive on this computer.\n' +
      'Use when: the user provides a local folder path or .zip file path (or base64 ZIP) for an Agent Plugins Specification package to add to Jenzi.\n' +
      'Don\'t use when: installing a regular HTML/JS plugin — use plugins.install instead; downloading a standalone skill from GitHub — use skills_install_github instead.\n' +
      'Arguments: path (optional string, up to 4096 chars — preferred; path to a folder containing plugin.json or a .zip file); zipBase64 (optional string — base64-encoded .zip up to 32 MiB of raw bytes, used by the Add button).\n' +
      'Returns: Updated array of all installed AgentPluginToolRow entries (same shape as agent_plugins.list) with the new plugin enabled.\n' +
      'Side effects: Validates plugin.json and archive entries, asks the owner in chat, then writes the plugin into the local Agent plugin store and reconciles linked provider faces without executing plugin code.\n' +
      'Fails when: path/zipBase64 is missing or not a folder/.zip or plugin.json is invalid (AGENT_PLUGIN_INVALID_MANIFEST), archive exceeds 32 MiB or entry limits (AGENT_PLUGIN_TOO_LARGE), archive contains unsafe paths (AGENT_PLUGIN_UNSAFE_ARCHIVE), ID conflicts (AGENT_PLUGIN_ID_CONFLICT), or store installation fails (AGENT_PLUGIN_INSTALL_FAILED).\n' +
      'Keywords: install agent plugin, import skill zip, add skill pack. Example requests: "Install the agent plugin from this zip file"; "Add the skill package in this folder".',
    risk: 'write', properties: { path: { type: 'string' }, zipBase64: { type: 'string', description: 'The .zip contents, base64. Used by the Add button; prefer path.' } },
  },
  'agent_plugins.enable': {
    description:
      'Turn an installed Agent plugin on so its skills are active.\n' +
      'Use when: the person\'s current request plainly needs an Agent plugin that is off, or they ask for one. Then say you switched it on and that they can switch it off; its tools are ready from their next message, while its skill text can be read now with agent_plugins.read_skill.\n' +
      'Don\'t use when: turning an Agent plugin off — use agent_plugins.disable instead; enabling a standalone GitHub skill — use skills.set_enabled instead.\n' +
      'Arguments: id (required): plugin ID obtained from agent_plugins.list. Optional appId changes only that app’s switch.\n' +
      'Returns: Updated plugin row. Scoped changes set enabledInApp to true. Global enables set enabled to true and include changed.\n' +
      'Side effects: With appId, clears the per-app override. The globally disabled plugin stays disabled. Otherwise enables the plugin globally, including its linked provider if any. Does not modify plugin files.\n' +
      'Fails when: id is empty or over 64 chars (AGENT_PLUGIN_INVALID_MANIFEST), or plugin is not installed (AGENT_PLUGIN_NOT_INSTALLED).\n' +
      'Keywords: enable agent plugin, turn on skill pack, activate agent plugin. Example requests: "Turn on the UI design agent plugin"; "Enable this skill package".',
    risk: 'write', properties: { id: pluginId, appId }, required: ['id'], inputExample: { id: 'ui-ux-design' },
  },
  'agent_plugins.disable': {
    description:
      'Turn an installed Agent plugin off without removing its files.\n' +
      'Use when: the user wants to deactivate an Agent plugin.\n' +
      'Don\'t use when: turning an Agent plugin on — use agent_plugins.enable instead; removing an Agent plugin\'s files — use agent_plugins.uninstall instead; disabling a standalone skill — use skills.set_enabled instead.\n' +
      'Arguments: id (required): plugin ID obtained from agent_plugins.list. Optional appId changes only that app’s switch.\n' +
      'Returns: Updated plugin row with enabledInApp false for an app switch or enabled false for a global switch.\n' +
      'Side effects: With appId, switches off the plugin’s assistant face for that app only. Otherwise disables it globally, including its linked provider if any. Does not delete plugin files.\n' +
      'Fails when: id is empty or over 64 chars (AGENT_PLUGIN_INVALID_MANIFEST), or plugin is not installed (AGENT_PLUGIN_NOT_INSTALLED).\n' +
      'Keywords: disable agent plugin, turn off skill pack, pause agent plugin. Example requests: "Turn off the UI design agent plugin"; "Disable that skill package for now".',
    risk: 'write', properties: { id: pluginId, appId }, required: ['id'], inputExample: { id: 'ui-ux-design' },
  },
  'agent_plugins.uninstall': {
    description:
      'Remove an installed Agent plugin after owner approval.\n' +
      'Use when: the user wants to uninstall an Agent plugin they added.\n' +
      'Don\'t use when: only disabling an Agent plugin — use agent_plugins.disable instead; removing a regular HTML/JS plugin — use plugins.remove instead; removing a standalone GitHub skill — use skills.remove instead.\n' +
      'Arguments: id (required): plugin ID obtained from agent_plugins.list.\n' +
      'Returns: { removed: id }.\n' +
      'Side effects: Shows an owner confirmation card and, if approved, deletes the owner-installed Agent plugin from the store; does not remove bundled plugins or touch the original source folder/ZIP.\n' +
      'Fails when: id is empty or over 64 chars (AGENT_PLUGIN_INVALID_MANIFEST), plugin is not installed (AGENT_PLUGIN_NOT_INSTALLED), plugin ships bundled with Jenzi (AGENT_PLUGIN_NOT_UNINSTALLABLE), or owner declines confirmation.\n' +
      'Keywords: uninstall agent plugin, remove skill pack, delete agent plugin. Example requests: "Remove the agent plugin I installed"; "Uninstall that skill package".',
    risk: 'write', properties: { id: pluginId }, required: ['id'], inputExample: { id: 'ui-ux-design' },
  },
} as const;

export const agentPluginEffects: Record<AgentPluginToolId, readonly Effect[]> = {
  'agent_plugins.list': ['read'], 'agent_plugins.read_skill': ['read'], 'agent_plugins.read_file': ['read'], 'agent_plugins.install': ['write'], 'agent_plugins.enable': ['write'],
  'agent_plugins.disable': ['write'], 'agent_plugins.uninstall': ['delete'],
};

export const agentPluginToolIds = Object.keys(agentPluginCapabilities) as AgentPluginToolId[];
export const isAgentPluginTool = (tool: unknown): tool is AgentPluginToolId => typeof tool === 'string' && Object.hasOwn(agentPluginCapabilities, tool);

/** Fields a chat model or a page may see: no store paths. */
export const agentPluginToolRow = ({ pluginId: id, displayName, version, description, skills, enabled, origin, providerPlugin, files, archiveDigest, keywords, mcpServerIds }: AgentPluginRow) =>
  ({ id, name: displayName, version, description, skills: skills.map(skill => skill.name), enabled, origin, files, archiveDigest, keywords, mcpServerIds, skillDetails: skills.map(({ name, summary }) => ({ name, summary: summary ?? '' })),
    ...(providerPlugin ? { providerPlugin } : {}) });

export type AgentPluginToolRow = ReturnType<typeof agentPluginToolRow> & { enabledInApp?: boolean };
type ScopeStore = Pick<Awaited<ReturnType<typeof import('./jini-store.ts').createJiniAgentPluginStore>>,
  'readScopeDisabledPlugins' | 'setScopeEnabled'>;

function text(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || !value || value.length > max) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', `Invalid ${field}.`);
  return value;
}

export function createAgentPluginTools(service: AgentPluginsService, readSkill: (input: AgentPluginSkillInput) => Promise<AgentPluginSkillContent>,
  readFile: (input: AgentPluginFileInput) => Promise<AgentPluginFile>, scopes?: ScopeStore) {
  async function list(pluginScope?: string): Promise<AgentPluginToolRow[]> {
    const disabled = pluginScope && await scopes?.readScopeDisabledPlugins(pluginScope);
    return (await service.list()).map(row => ({ ...agentPluginToolRow(row),
      ...(disabled && { enabledInApp: !disabled.has(row.pluginId) }) }));
  }

  async function setEnabled(tool: 'agent_plugins.enable' | 'agent_plugins.disable', id: string, pluginScope?: string) {
    const enabled = tool === 'agent_plugins.enable';
    if (pluginScope && scopes) {
      await scopes.setScopeEnabled(id, pluginScope, enabled, 'owner');
      return (await list(pluginScope)).find(row => row.id === id);
    }
    const before = (await service.list()).find(row => row.pluginId === id)?.enabled;
    await service.setEnabled(id, enabled);
    const after = (await list()).find(row => row.id === id);
    return after && enabled ? { ...after, changed: !before } : after;
  }

  async function assertScopeEnabled(id: string, pluginScope?: string) {
    if (pluginScope && (await scopes?.readScopeDisabledPlugins(pluginScope))?.has(id)) {
      throw new ToolInputError({ message: 'This Agent plugin is switched off in this app.' });
    }
  }

  return {
    async dispatch(tool: AgentPluginToolId, input: Record<string, unknown>, pluginScope?: string, review?: AgentPluginInstallReview) {
      switch (tool) {
        case 'agent_plugins.list': return list(pluginScope);
        case 'agent_plugins.read_skill': {
          const { id, skill, file } = input;
          if (typeof id !== 'string' || !isAgentPluginName({ value: id })) {
            throw new ToolInputError({ message: 'Use the plugin ID from agent_plugins.list.' });
          }
          await assertScopeEnabled(id, pluginScope);
          return readSkill({ id, ...(skill === undefined ? {} : { skill: text(skill, 'skill name', 256) }),
            ...(file === undefined ? {} : { file: text(file, 'skill file', 4096) }) });
        }
        case 'agent_plugins.read_file': {
          const id = text(input.id, 'id', 64);
          await assertScopeEnabled(id, pluginScope);
          return readFile({ id, file: text(input.file, 'file', 4096),
            ...(input.archiveDigest === undefined ? {} : { archiveDigest: text(input.archiveDigest, 'archiveDigest', 256) }) });
        }
        case 'agent_plugins.install': {
          if (typeof input.zipBase64 === 'string') {
            if (input.zipBase64.length > Math.ceil(maxZipBytes / 3) * 4) throw zipSizeError();
            await service.installZip(Buffer.from(input.zipBase64, 'base64'), review);
          }
          else {
            const path = resolve(text(input.path, 'path', 4096));
            if ((await stat(path).catch(() => undefined))?.isDirectory()) await service.installFolder(path, review);
            else if (/\.zip$/i.test(path)) await service.installZip(await readLocalZip(path), review);
            else throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', 'Pass a plugin folder or a .zip file.');
          }
          return (await service.list()).map(agentPluginToolRow);
        }
        case 'agent_plugins.enable': case 'agent_plugins.disable':
          return setEnabled(tool, text(input.id, 'id', 64), pluginScope);
        case 'agent_plugins.uninstall': {
          const id = text(input.id, 'id', 64);
          await service.uninstall(id);
          return { removed: id };
        }
      }
    },
    /** The card the host shows before an uninstall; undefined when the id is unknown (the tool then reports it). */
    async uninstallConfirmation(id: unknown) {
      const row = (await service.list()).find(item => item.pluginId === id);
      if (!row) return undefined;
      return { title: 'Remove this Agent plugin?', description: 'Its skills stop being available. You can install it again from its folder or ZIP.', danger: true,
        details: [{ label: 'Plugin', value: `${row.displayName}${row.version ? ` ${row.version}` : ''}` }, { label: 'Skills', value: row.skills.map(skill => skill.name).join(', ') || 'none' }] };
    },
  };
}
export type AgentPluginTools = ReturnType<typeof createAgentPluginTools>;
