import { Trash as TrashScreen, type TrashPort } from '@jenzi/trash/react';
import { invoke } from '../../shared/api';
import { translateShell } from './settings';

const port: TrashPort = {
  listTrash: input => invoke('trash.list', input),
  restoreTrashItems: input => invoke('trash.restore', input),
  purgeTrashItems: input => invoke('trash.purge', input),
};

export const Trash = () => <TrashScreen port={port} translate={translateShell} />;
