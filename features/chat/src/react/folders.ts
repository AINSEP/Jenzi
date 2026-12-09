import { useMemo } from 'react';
import { useFolderDropBridge } from '@jini-ai/admin/shell/components/AssistantDock/hooks/composer-files.hooks';
import { getFolderDropPort } from '@jini-ai/admin/screens/fs-files/folder-drop-port';
import { folderPathsFromDataTransfer } from '@jini-ai/ui/core';
import type { ChatDockPorts } from './ports';
import { readLocal, writeLocal } from './hooks';

export const createNativeFolderPickerDeps = ({ invoke, statusOf }: ChatDockPorts) => ({
  probe: () => invoke('folders.probe', {}),
  pick: () => invoke('folders.pick', {}),
  isDialogAlreadyOpen: (error: unknown) => statusOf(error) === 409,
});

const getPort = () => getFolderDropPort({ targetWindow: undefined, bridgeKey: 'jenziFiles' });
export const isDesktop = () => getPort() !== null;

export function useScopedFolderDrop({ invoke, statusOf }: ChatDockPorts, scope: string, input: Omit<Parameters<typeof useFolderDropBridge>[0], 'folderDropDeps'>) {
  const folderDropDeps = useMemo(() => {
    const key = 'jenzi-folder:' + scope;
    return {
      getPort, folderPathsFromDataTransfer,
      getCustomRoot: async () => ({ path: readLocal<string | null>({ key, fallback: null }) }),
      async setCustomRoot(path: string) {
        await invoke('folders.validate', { path });
        if (!writeLocal({ key, value: path })) throw new Error('Could not remember this folder.');
      },
      readFailure: (error: unknown) => statusOf(error) !== undefined ? { code: 'INVALID_PATH', message: (error as Error).message } : null,
    };
  }, [scope, statusOf, invoke]);
  return useFolderDropBridge({ ...input, folderDropDeps });
}
