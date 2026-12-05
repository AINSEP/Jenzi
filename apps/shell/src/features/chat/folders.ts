import { useMemo } from 'react';
import { useFolderDropBridge } from '@jini-ai/admin/shell/components/AssistantDock/hooks/composer-files.hooks';
import { getFolderDropPort } from '@jini-ai/admin/screens/fs-files/folder-drop-port';
import { folderPathsFromDataTransfer } from '@jini-ai/ui/core';
import { ApiError, invoke } from '../../shared/api';
import { readLocal, writeLocal } from './hooks';

export const nativeFolderPickerDeps = {
  probe: () => invoke('folders.probe', {}),
  pick: () => invoke('folders.pick', {}),
  isDialogAlreadyOpen: (error: unknown) => error instanceof ApiError && error.status === 409,
};

const getPort = () => getFolderDropPort({ targetWindow: undefined, bridgeKey: 'jenziFiles' });
export const isDesktop = () => getPort() !== null;

export function useScopedFolderDrop(scope: string, input: Omit<Parameters<typeof useFolderDropBridge>[0], 'folderDropDeps'>) {
  const folderDropDeps = useMemo(() => {
    const key = 'jenzi-folder:' + scope;
    return {
      getPort, folderPathsFromDataTransfer,
      getCustomRoot: async () => ({ path: readLocal<string | null>(key, null) }),
      async setCustomRoot(path: string) {
        await invoke('folders.validate', { path });
        if (!writeLocal(key, path)) throw new Error('Could not remember this folder.');
      },
      readFailure: (error: unknown) => error instanceof ApiError ? { code: 'INVALID_PATH', message: error.message } : null,
    };
  }, [scope]);
  return useFolderDropBridge({ ...input, folderDropDeps });
}
