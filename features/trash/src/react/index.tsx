import { Trash as TrashView } from '@jini-ai/admin/screens/trash/Trash';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import { useJenziTrash } from './hooks';
import type { TrashPort } from '@jini-ai/admin/screens/trash/hooks/trash-port.hooks';

export type { TrashPort };

export function Trash({ translate, port }: { port: TrashPort; translate: (copy: { locale: string; key: string }) => string }) {
  return <div className="jenzi-trash">
    <FetchQueryProvider>
      <TrashView useTrashHook={() => useJenziTrash(port)} translateAdminNavLabel={translate} />
    </FetchQueryProvider>
  </div>;
}
