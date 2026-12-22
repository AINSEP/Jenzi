import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { SkillInstallPayload } from '@jini-ai/core/contracts/site/skill-install';
import { SKILL_STATE_FILE_NAME } from '@jini-ai/agentic/skills/install';
import { installSkill, listManagedSkills, setSkillEnabled, uninstallSkill } from '@jini-ai/agentic/skills/site/install-service';
import { buildSkillToolRegistrations, loadInstalledSkillToolSources } from '@jini-ai/agentic/skills/site/tool-registrations';
import { PLUGIN_PACKAGE_FILE_LIMITS, readPluginPackageFiles } from '@jini-ai/plugins/host/node';
import { createSkillFetch, skillLayoutForProfile } from './site-host.ts';

export { skillsWorkspaceId } from './scope.ts';
import { skillsWorkspaceId as workspaceId } from './scope.ts';

export async function createSkillsService(dataDir: string, fetchOverride?: typeof fetch,
  trackClient?: (client: HttpClientPort) => HttpClientPort) {
  const skillFetch = fetchOverride ?? createSkillFetch(trackClient);
  const skillLayout = skillLayoutForProfile(dataDir);
  await mkdir(skillLayout.root, { recursive: true, mode: 0o700 });
  const context = { skillLayout, workspaceId, siteBinding: { dir: dataDir } };
  const loadSkillSources = ({ includeDisabled }: { includeDisabled?: boolean }) =>
    loadInstalledSkillToolSources({ ...context, includeDisabled });
  const readSkillFiles = ({ directory }: { directory: string }) => {
    const containerDir = skillLayout.forWorkspace({ workspaceId }).root;
    return readPluginPackageFiles({ input: { rootDir: join(containerDir, directory), containerDir } });
  };
  const withExtensionApprovalPolicy: Parameters<typeof buildSkillToolRegistrations>[0]['withExtensionApprovalPolicy'] =
    ({ registration }) => registration;
  return {
    context, skillFetch, loadSkillSources, readSkillFiles, withExtensionApprovalPolicy,
    fileLimits: PLUGIN_PACKAGE_FILE_LIMITS, installRecordFileName: SKILL_STATE_FILE_NAME,
    install: (input: SkillInstallPayload) =>
      installSkill({ ...input, ...context }, { fetchImpl: skillFetch }),
    list: () => listManagedSkills(context),
    setEnabled: ({ toolId, enabled }: { toolId: string; enabled: boolean }) => setSkillEnabled({ ...context, toolId, enabled }),
    remove: ({ toolId }: { toolId: string }) => uninstallSkill({ ...context, toolId }),
  };
}
