import { Trash as TrashView } from '@jini-ai/admin/screens/trash/Trash';
import { FetchQueryProvider, useFetchQuery, useInvalidate } from '@jini-ai/ui/fetch-query';
import { AdminKitProvider, type AdminKit } from '@jini-ai/admin/react/kit';
import { useT } from '@jini-ai/ui';
import { InfoTip, useInfoTip, infoTipBubbleStyle } from '@jini-ai/ui/admin-widgets';
import { useFocusTrap, useSettlementGeneration } from '@jini-ai/ui/panel-kit';
import { useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import { useJenziTrash } from './hooks';
import type { TrashPort } from '@jini-ai/admin/screens/trash/hooks/trash-port.hooks';

export type { TrashPort };

const kit = {
  query: { useFetchQuery, useInvalidate },
  components: { InfoTip },
  hooks: { useT, useFocusTrap, useSettlementGeneration, useConfirmController, useNativeDialog, useInfoTip },
  values: { infoTipBubbleStyle },
} satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };
export function Trash({ translate, port }: { port: TrashPort; translate: (copy: { locale: string; key: string }) => string }) {
  return <div className="jenzi-trash">
    <FetchQueryProvider>
      <AdminKitProvider kit={kit as unknown as AdminKit}>
        <TrashView useTrashHook={() => useJenziTrash(port)} translateAdminNavLabel={translate} />
      </AdminKitProvider>
    </FetchQueryProvider>
  </div>;
}
