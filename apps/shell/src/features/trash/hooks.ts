import { useTrash, type TrashT } from '@jini-ai/admin/screens/trash/hooks/use-trash.hooks';
import type { TrashPort } from '@jini-ai/admin/screens/trash/hooks/trash-port.hooks';
import { useI18n } from '@jini-ai/ui';
import { invoke } from '../../shared/api';

const port: TrashPort = {
  listTrash: input => invoke('trash.list', input),
  restoreTrashItems: input => invoke('trash.restore', input),
  purgeTrashItems: input => invoke('trash.purge', input),
};
const copy: Record<string, string> = {
  "Deleted items wait here so you can restore them until their days run out. Collection entries aren't kept in Trash. Deleted theme files go to the theme's own trash — ask the assistant to restore them.":
    'Deleted apps, Design boards and screens can be restored here.',
  'Items moved to Trash now are permanently deleted after {days} days. Items trashed earlier keep the date shown on their row.':
    'Items stay here until you delete them permanently.',
  'Each item shows how many days it has left.': '',
};
export function useJenziTrash() {
  const { locale, t } = useI18n();
  const translate: TrashT = ({ key }) => t(copy[key] ?? key);
  return useTrash({ port, locale, t: translate, describeLoadError: () => t('Jenzi could not load Trash.'),
    describeApiError: ({ e, fallback }) => e instanceof Error ? e.message : fallback });
}
