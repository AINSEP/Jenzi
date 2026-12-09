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
  'skills.list': { description: 'List standalone Jenzi skills, their tool IDs, provenance and enabled state.', risk: 'read', properties: {} },
  'skills.files': { description: 'Inspect contained files of an installed standalone skill. Use its toolId from skills.list.',
    risk: 'read', properties: idProperties, required: ['toolId'], inputExample: { toolId: 'skill_release_notes' } },
  [SKILLS_INSTALL_TOOL_ID]: { properties: githubSchema.properties, required: githubSchema.required,
    description: github.description, risk: 'write', inputExample: { githubUrl: 'https://github.com/example/example-skills/tree/main/skills/release-notes' } },
  'skills.set_enabled': { description: 'Enable or disable an installed standalone skill in this Jenzi profile.',
    risk: 'write', properties: { ...idProperties, enabled: { type: 'boolean' } }, required: ['toolId', 'enabled'], inputExample: { toolId: 'skill_release_notes', enabled: true } },
  'skills.remove': { description: 'Ask the owner to remove an installed standalone skill and its files. Use its toolId from skills.list.',
    risk: 'write', properties: idProperties, required: ['toolId'], inputExample: { toolId: 'skill_release_notes' } },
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
      if (skill) return { title: 'Remove this skill?', description: 'The skill and its bundled files will be removed from this profile.',
        details: [{ label: 'Skill', value: skill.name }, { label: 'Tool ID', value: skill.toolId }] };
    },
  };
}
