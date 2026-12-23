import { posix } from 'node:path';
import { SkillInputError } from '@jini-ai/agentic/skills/install';
import { SKILLS_INSTALL_TOOL_ID, catalog, contributeSkillsInstallTools } from '@jini-ai/agentic/skills/site/install-tool';
import { ToolInputError, type ToolExecutionContext } from '@jini-ai/core';
import type { CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import type { createSkillsService } from './index.ts';

const github = catalog[0]!;
const githubSchema = github.inputSchema as unknown as CapabilityInputSchema;
const skillId = { type: 'string', pattern: '^skill_[a-z0-9_]{1,64}$' };
const idProperties = { toolId: skillId };
export const skillsCapabilities = {
  'skills.list': {
    description:
      'List all standalone Jenzi skills installed in this profile with their tool IDs, provenance, and enabled state.\n' +
      'Use when: the user asks what standalone skills are installed, where they came from, or which toolId to use.\n' +
      'Don\'t use when: listing Agent plugin skill packs — use agent_plugins.list instead; listing HTML/JS plugins — use plugins.list instead; reading files inside one skill — use skills.files instead.\n' +
      'Arguments: None.\n' +
      'Returns: Array of managed skill records (including toolId, name, provenance, and enabled state). Pass toolId to skills.files, skills.set_enabled, or skills.remove.\n' +
      'Side effects: None; read-only.\n' +
      'Fails when: the request is aborted or skill storage cannot be read (ToolInputError).\n' +
      'Keywords: standalone skills, installed skills, skill list. Example requests: "What skills do I have installed?"; "Show my standalone skills and whether they are enabled".',
    risk: 'read', properties: {},
  },
  'skills.files': {
    description:
      'Read the contained files of one installed standalone skill without executing any code.\n' +
      'Use when: the user or assistant needs to inspect the instructions or bundled files of an installed standalone skill.\n' +
      'Don\'t use when: listing installed skills — use skills.list instead; reading a skill inside an Agent plugin — use agent_plugins.read_skill instead.\n' +
      'Arguments: toolId (required string matching ^skill_[a-z0-9_]{1,64}$): obtain from skills.list.\n' +
      'Returns: { toolId, files, truncated, limits } with the skill\'s files (excluding the internal install record file) and file size/count limits.\n' +
      'Side effects: None; read-only and executes no code.\n' +
      'Fails when: toolId fails schema validation (ToolInputNormalizationError), the skill is not found or has no directory (ToolInputError), or the request is aborted.\n' +
      'Keywords: skill files, inspect skill, read skill contents. Example requests: "Show me the files inside my release notes skill"; "Read what that standalone skill contains".',
    risk: 'read', properties: idProperties, required: ['toolId'], inputExample: { toolId: 'skill_release_notes' },
  },
  [SKILLS_INSTALL_TOOL_ID]: {
    properties: githubSchema.properties, required: githubSchema.required,
    description:
      'Download and install a standalone skill from a public GitHub URL after owner confirmation.\n' +
      'Use when: the user shares a public https://github.com/... skill URL and asks to install it into this Jenzi profile.\n' +
      'Don\'t use when: installing a local folder or .zip Agent plugin — use agent_plugins.install instead; installing a local HTML/JS plugin — use plugins.install instead; enabling an already-installed skill — use skills.set_enabled instead.\n' +
      'Arguments: githubUrl (required string): public HTTPS GitHub URL (https://github.com/...) with no credentials, query string, or fragment, plus any schema-supported optional fields.\n' +
      'Returns: Installation result with the installed skill\'s metadata and pinned commit provenance.\n' +
      'Side effects: Prompts the owner with a download confirmation card and, if approved, writes the pinned commit\'s skill files into this Jenzi profile; installation runs no code.\n' +
      'Fails when: githubUrl is missing or not a clean public https://github.com URL (ToolInputError), input fails schema validation (ToolInputNormalizationError), owner declines confirmation, fetch or package validation fails (ToolInputError).\n' +
      'Keywords: install github skill, download skill, add skill from url. Example requests: "Install this skill from GitHub"; "Download the release notes skill from this GitHub link".',
    risk: 'write', inputExample: { githubUrl: 'https://github.com/example/example-skills/tree/main/skills/release-notes' },
  },
  'skills.set_enabled': {
    description:
      'Enable or disable an installed standalone skill in this Jenzi profile.\n' +
      'Use when: the user wants to turn a standalone skill on or off without removing its files.\n' +
      'Don\'t use when: permanently deleting a skill — use skills.remove instead; toggling an Agent plugin — use agent_plugins.enable or agent_plugins.disable instead; toggling an HTML/JS plugin — use plugins.enable or plugins.disable instead.\n' +
      'Arguments: toolId (required string matching ^skill_[a-z0-9_]{1,64}$, from skills.list); enabled (required boolean: true to turn on, false to turn off).\n' +
      'Returns: { updated: true }.\n' +
      'Side effects: Persists the skill\'s enabled flag in this profile; does not download, edit, or delete skill files.\n' +
      'Fails when: toolId or enabled fails schema validation (ToolInputNormalizationError), the skill is not found (ToolInputError), or the request is aborted.\n' +
      'Keywords: toggle skill, enable skill, disable skill. Example requests: "Turn off the release notes skill"; "Enable my standalone skill".',
    risk: 'write', properties: { ...idProperties, enabled: { type: 'boolean' } }, required: ['toolId', 'enabled'], inputExample: { toolId: 'skill_release_notes', enabled: true },
  },
  'skills.remove': {
    description:
      'Remove an installed standalone skill and its bundled files after owner confirmation.\n' +
      'Use when: the user wants to uninstall and delete a standalone skill from this Jenzi profile.\n' +
      'Don\'t use when: only pausing a skill — use skills.set_enabled with enabled: false instead; removing an Agent plugin — use agent_plugins.uninstall instead; removing an HTML/JS plugin — use plugins.remove instead.\n' +
      'Arguments: toolId (required string matching ^skill_[a-z0-9_]{1,64}$): obtain from skills.list.\n' +
      'Returns: { removed: true }.\n' +
      'Side effects: Shows an owner confirmation card and, if approved, deletes the skill and its bundled files from this profile; does not affect the upstream GitHub repository.\n' +
      'Fails when: toolId fails schema validation (ToolInputNormalizationError), the skill is not found (ToolInputError), owner declines confirmation, or the request is aborted.\n' +
      'Keywords: remove skill, uninstall skill, delete standalone skill. Example requests: "Uninstall the release notes skill"; "Delete that standalone skill from my profile".',
    risk: 'write', properties: idProperties, required: ['toolId'], inputExample: { toolId: 'skill_release_notes' },
  },
} satisfies Record<string, Omit<CapabilityInputSchema, 'type'> & { description: string; risk: 'read' | 'write'; inputExample?: Record<string, string | boolean> }>;

type SkillsToolId = keyof typeof skillsCapabilities;
export const isSkillsTool = (id: unknown): id is SkillsToolId => typeof id === 'string' && Object.hasOwn(skillsCapabilities, id);
export const skillsEffects = {
  'skills.list': ['read'], 'skills.files': ['read'], [SKILLS_INSTALL_TOOL_ID]: ['download'],
  'skills.set_enabled': ['write'], 'skills.remove': ['delete'],
} as const;

// Like Tovu's tool-catalog-manifest, use Jini's GitHub contributor. Download/delete confirmation
// is supplied by the shell's existing ToolExecutor delegate, before these handlers see a call.
export function bindSkillsTools(service: Awaited<ReturnType<typeof createSkillsService>>, ownerId: string) {
  const [install] = contributeSkillsInstallTools().build({
    ...service.context,
    skillFetch: service.skillFetch,
    authorize: async ({ principalId, workspaceId, permission }) => ({
      allowed: principalId === ownerId && workspaceId === service.context.workspaceId && permission === 'admin.assistant.use',
      reason: 'Skills are available to the local shell owner.',
    }),
  }, undefined);
  return {
    async execute(tool: SkillsToolId, context: ToolExecutionContext) {
      context.signal.throwIfAborted();
      const { toolId, enabled } = context.input as { toolId: string; enabled: boolean };
      try {
        if (tool === SKILLS_INSTALL_TOOL_ID) return await install!.handler(context);
        if (tool === 'skills.list') return await service.list();
        if (tool === 'skills.set_enabled') {
          await service.setEnabled({ toolId, enabled });
          return { updated: true };
        }
        if (tool === 'skills.remove') {
          await service.remove({ toolId });
          return { removed: true };
        }
        const source = (await service.loadSkillSources({ includeDisabled: true })).find(skill => skill.id === toolId);
        if (!source?.directory) throw new SkillInputError({ message: 'Skill was not found.' });
        const { files, truncated } = await service.readSkillFiles({ directory: source.directory });
        return { toolId, files: files.filter(file => posix.basename(file.relativePath) !== service.installRecordFileName),
          truncated, limits: service.fileLimits };
      } catch (error) {
        if (error instanceof SkillInputError) throw new ToolInputError({ message: error.message });
        throw error;
      }
    },
    async confirmation(tool: string, input: Record<string, unknown>) {
      if (tool === SKILLS_INSTALL_TOOL_ID) {
        const url = typeof input.githubUrl === 'string' ? URL.parse(input.githubUrl) : null;
        if (!url || url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash) {
          throw new ToolInputError({ message: 'Provide the public HTTPS GitHub URL of the skill.' });
        }
        return { title: 'Download this GitHub skill?', description: 'Jenzi installs the files at one pinned repository commit. Installation runs no code.',
          details: [{ label: 'Source', value: url.href }] };
      }
      if (tool !== 'skills.remove') return;
      const skill = (await service.list()).find(({ toolId }) => toolId === input.toolId);
      if (skill) return { title: 'Remove this skill?', description: 'The skill and its bundled files will be removed from this profile.', danger: true,
        details: [{ label: 'Skill', value: skill.name }, { label: 'Tool ID', value: skill.toolId }] };
    },
  };
}
