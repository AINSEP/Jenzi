import { Trash as TrashScreen, type TrashPort } from '@jenzi/trash/react';
import { clearAppChatQueue } from '@jenzi/chat/react';
import { invoke } from '../../shared/api';
import { translateShell } from './settings';

export type { TrashPurgeReport } from '@jenzi/trash';

const port: TrashPort = {
  listTrash: input => invoke('trash.list', input),
  restoreTrashItems: input => invoke('trash.restore', input),
  async purgeTrashItems(input) {
    const report = await invoke('trash.purge', input);
    report.purgedAppIds.forEach(clearAppChatQueue);
    return report;
  },
};

export const Trash = () => <TrashScreen port={port} translate={translateShell} />;
