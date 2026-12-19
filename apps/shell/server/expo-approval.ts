import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { renderConfirmationDocument } from '@jini-ai/ui/mcp-ui/surfaces';
import { expoRegistry } from './composition/slices/preview.ts';
import { expoDependencies } from './starter.ts';

type Platform = 'expo' | 'linked';

async function present(path: string) {
  try { return (await lstat(path)).isFile(); }
  catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    return false;
  }
}

/** Read only after the full SDK readiness check fails. A missing Go package or
 * interrupted setup can leave an existing Expo copy without a usable marker. */
export async function hasExpoCopy(dataDir: string, platform: Platform) {
  const root = join(dataDir, 'expo');
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^(?:linked-)?sdk-\d+\.\d+\.\d+$/.test(entry.name)) continue;
    if (platform !== 'linked' && entry.name.startsWith('linked-')) continue;
    const sdk = join(root, entry.name);
    if (await present(join(sdk, '.installed')) || await present(join(sdk, 'node_modules', 'expo', 'package.json'))) return true;
  }
  return false;
}

export function expoApprovalDocument({ id, platform, summary, token, webReady, update }: {
  id: string; platform: Platform; summary: string; token: string; webReady: boolean; update: boolean;
}) {
  const scope = webReady ? 'Web is ready. Only Phone needs these packages.'
    : platform === 'linked' ? 'Jenzi needs these packages to build the web page and run the phone preview.'
    : 'Jenzi needs these packages for the phone preview.';
  const packages = Object.entries(expoDependencies).map(([name, version]) => name + '@' + version).join(', ');
  return renderConfirmationDocument({
    title: summary,
    description: scope + (update ? ' Updating Expo does not change your project files.'
      : ' This one-time download does not change your project files.'),
    details: [{ label: 'SDK', value: 'Expo SDK ' + expoDependencies.expo }, { label: 'Source', value: expoRegistry },
      { label: 'Packages', value: (platform === 'linked' ? 'Linked Web + Expo starter lockfile, plus ' : '') + packages
        + ', plus the Expo Go packages that Expo SDK ' + expoDependencies.expo + ' lists (expo-audio, expo-file-system and similar)' },
      { label: 'Cost', value: 'No package fee. npm resolves transitive dependencies and uses your network and disk.' }],
    confirm: { label: update ? 'Update Expo' : 'Download once', toolName: 'workspace.expo_answer', params: { id, token, decision: 'download' } },
    cancel: { label: 'Cancel', toolName: 'workspace.expo_answer', params: { id, token, decision: 'cancel' } },
  });
}
