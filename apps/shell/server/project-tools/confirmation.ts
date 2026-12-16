import { isSkillsTool } from '../composition/slices/skills.ts';
import { packageRequest, packageRegistry } from '../dependencies.ts';
import { deletionPaths, object, string } from './inputs.ts';
import type { ProjectToolsRuntime } from './runtime.ts';
import type { Confirmation } from './scope.ts';

export function createConfirmation(runtime: ProjectToolsRuntime) {
  const { skillsTools, plugins, agentPlugins, secrets, apps, trash, expoBuild, registry } = runtime;
  async function confirmation(tool: string, args: unknown, signal: AbortSignal): Promise<Confirmation | undefined> {
    if (isSkillsTool(tool)) return skillsTools.confirmation(tool, object(args));
    if (tool === 'plugins.remove') return plugins.removeConfirmation(object(args).id);
    if (tool === 'agent_plugins.uninstall') return agentPlugins.uninstallConfirmation(object(args).id);
    if (tool === 'secrets.delete') {
      const row = await secrets.findForRemoval(object(args).id);
      if (!row) return;
      return { title: 'Delete this secret?', description: 'The saved credential will be removed. Its value is not shown.',
        details: [{ label: 'Secret', value: row.name }, { label: 'Scope', value: row.appId ?? 'Jenzi' }] };
    }
    if (tool === 'apps.trash') {
      const app = await apps.summary(string(object(args).id, 36)).catch(() => undefined);
      if (!app) return;
      return { title: 'Move this app to Trash?', description: 'Trash keeps the app. You can restore it from Trash.',
        details: [{ label: 'App', value: app.name }] };
    }
    if (tool === 'trash.purge') return { title: 'Delete these items permanently?',
      description: 'The selected items cannot be restored after this action.', details: await trash.describe(object(args).ids, signal) };
    if (tool === 'workspace.terminal') {
      const action = string(object(args).action, 12);
      return { title: 'Allow this terminal action?', description: 'This acts on the open Workbench only.',
        details: [{ label: 'Action', value: action }] };
    }
    if (tool === 'expo.dev_build') {
      return { title: 'Start an Expo cloud build?',
        description: 'Expo builds this app’s mobile face in the cloud with your Expo access token. It uses your Expo build quota, and Expo may charge for it. Nothing is published to a store.',
        details: [{ label: 'Platform', value: 'Android' }, { label: 'Build', value: 'Development build (APK)' },
          { label: 'Builds used this month', value: `${await expoBuild.usage()} in this Jenzi profile (UTC), excluding other devices and tools` },
          { label: 'Account', value: 'Your Expo account, token from Secrets' }] };
    }
    if (tool === 'workspace.add_package') {
      const { name, version } = packageRequest(object(args));
      return { title: 'Download this package for the app?',
        description: 'npm may download dependencies. Installation scripts are disabled and app source is not changed.',
        details: [{ label: 'Package', value: version ? name + '@' + version : name + ' (the version the app’s Expo SDK lists, otherwise the latest)' },
          { label: 'Registry', value: packageRegistry(registry) }] };
    }
    if (tool !== 'workspace.delete_files') return;
    return { title: 'Delete these source files?', description: 'Jenzi checks the build before saving this deletion.',
      details: deletionPaths(object(args).paths).map(path => ({ label: 'File', value: path })) };
  }

  return confirmation;
}
