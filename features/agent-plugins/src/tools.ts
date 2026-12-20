import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isAgentPluginName } from '@jini-ai/agent-plugins/lifecycle';
import { ToolInputError } from '@jini-ai/core';
import { AgentPluginError } from './errors.ts';
import { maxZipBytes, readLocalZip, zipSizeError } from './zip.ts';
import type { AgentPluginRow, AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginsService } from './types.ts';

export type AgentPluginToolId = keyof typeof agentPluginCapabilities;
type Effect = 'read' | 'write' | 'delete';

const pluginId = { type: 'string', description: 'The plugin id from agent_plugins.list.' } as const;

/** Every Agent plugins button has exactly one of these. The app mounts them on its single tool dispatcher. */
export const agentPluginCapabilities = {
  'agent_plugins.list': { description: 'List Agent plugins (skills packages that follow the Agent Plugins Specification): id, name, version, skills, whether each is on, bundled or added by the owner, and the regular plugin it is tied to, if any.',
    risk: 'read', properties: {} },
  'agent_plugins.read_skill': { description: 'Read guidance from an enabled owner-installed Agent plugin. Find its ID and skill names with agent_plugins.list. Returns local text only and does not run plugin code.',
    risk: 'read', required: ['id'], inputExample: { id: 'ui-ux-design' }, properties: { id: pluginId,
      skill: { type: 'string', description: 'A declared skill name. Omit to read the default skill.' },
      file: { type: 'string', description: 'A supporting text file relative to the skill folder. Omit to read SKILL.md.' } } },
  'agent_plugins.install': { description: 'Install an Agent plugin from a folder or a .zip file on this computer. Pass its path. It is checked against the Agent Plugins Specification first and installed enabled by default.',
    risk: 'write', properties: { path: { type: 'string' }, zipBase64: { type: 'string', description: 'The .zip contents, base64. Used by the Add button; prefer path.' } } },
  'agent_plugins.enable': { description: 'Turn an Agent plugin on. A plugin tied to a regular plugin cannot be switched here: use the Plugins page.',
    risk: 'write', properties: { id: pluginId }, required: ['id'], inputExample: { id: 'ui-ux-design' } },
  'agent_plugins.disable': { description: 'Turn an Agent plugin off. A plugin tied to a regular plugin cannot be switched here: use the Plugins page.',
    risk: 'write', properties: { id: pluginId }, required: ['id'], inputExample: { id: 'ui-ux-design' } },
  'agent_plugins.uninstall': { description: 'Ask the owner to approve removing an Agent plugin they added. It must be off first. Bundled plugins cannot be removed.',
    risk: 'write', properties: { id: pluginId }, required: ['id'], inputExample: { id: 'ui-ux-design' } },
} as const;

export const agentPluginEffects: Record<AgentPluginToolId, readonly Effect[]> = {
  'agent_plugins.list': ['read'], 'agent_plugins.read_skill': ['read'], 'agent_plugins.install': ['write'], 'agent_plugins.enable': ['write'],
  'agent_plugins.disable': ['write'], 'agent_plugins.uninstall': ['delete'],
};

export const agentPluginToolIds = Object.keys(agentPluginCapabilities) as AgentPluginToolId[];
export const isAgentPluginTool = (tool: unknown): tool is AgentPluginToolId => typeof tool === 'string' && Object.hasOwn(agentPluginCapabilities, tool);

/** Fields a chat model or a page may see: no store paths. */
export const agentPluginToolRow = ({ pluginId: id, displayName, version, description, skills, enabled, origin, providerPlugin, files, archiveDigest, keywords, mcpServerIds }: AgentPluginRow) =>
  ({ id, name: displayName, version, description, skills: skills.map(skill => skill.name), enabled, origin, files, archiveDigest, keywords, mcpServerIds, skillDetails: skills.map(({ name, summary }) => ({ name, summary: summary ?? '' })),
    ...(providerPlugin ? { providerPlugin, switchOn: `Plugins page (${providerPlugin})` } : {}) });

export type AgentPluginToolRow = ReturnType<typeof agentPluginToolRow>;

function text(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || !value || value.length > max) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', `Invalid ${field}.`);
  return value;
}

export function createAgentPluginTools(service: AgentPluginsService, readSkill: (input: AgentPluginSkillInput) => Promise<AgentPluginSkillContent>) {
  return {
    async dispatch(tool: AgentPluginToolId, input: Record<string, unknown>) {
      switch (tool) {
        case 'agent_plugins.list': return (await service.list()).map(agentPluginToolRow);
        case 'agent_plugins.read_skill': {
          const { id, skill, file } = input;
          if (typeof id !== 'string' || !isAgentPluginName({ value: id })) {
            throw new ToolInputError({ message: 'Use the plugin ID from agent_plugins.list.' });
          }
          return readSkill({ id, ...(skill === undefined ? {} : { skill: text(skill, 'skill name', 256) }),
            ...(file === undefined ? {} : { file: text(file, 'skill file', 4096) }) });
        }
        case 'agent_plugins.install': {
          if (typeof input.zipBase64 === 'string') {
            if (input.zipBase64.length > Math.ceil(maxZipBytes / 3) * 4) throw zipSizeError();
            await service.installZip(Buffer.from(input.zipBase64, 'base64'));
          }
          else {
            const path = resolve(text(input.path, 'path', 4096));
            if ((await stat(path).catch(() => undefined))?.isDirectory()) await service.installFolder(path);
            else if (/\.zip$/i.test(path)) await service.installZip(await readLocalZip(path));
            else throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', 'Pass a plugin folder or a .zip file.');
          }
          return (await service.list()).map(agentPluginToolRow);
        }
        case 'agent_plugins.enable': case 'agent_plugins.disable': {
          const id = text(input.id, 'id', 64);
          await service.setEnabled(id, tool === 'agent_plugins.enable');
          return (await service.list()).map(agentPluginToolRow).find(row => row.id === id);
        }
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
      return { title: 'Remove this Agent plugin?', description: 'Its skills stop being available. You can install it again from its folder or ZIP.',
        details: [{ label: 'Plugin', value: `${row.displayName}${row.version ? ` ${row.version}` : ''}` }, { label: 'Skills', value: row.skills.map(skill => skill.name).join(', ') || 'none' }] };
    },
  };
}
export type AgentPluginTools = ReturnType<typeof createAgentPluginTools>;
