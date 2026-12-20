import { fileURLToPath } from 'node:url';
import { createTrash, trashRecord } from '@jenzi/trash/server';
import { appIdPattern } from '../../../src/shared/contracts.ts';
import { createDesignTools, type DesignTools } from '@jenzi/design/server';
export { DesignUploadRefused, designCapabilities, type DesignTools, type DesignTurn, type PreviewRenderer } from '@jenzi/design/server';
import { designPath } from '../../../src/shared/design.ts';
import { reverseChanges } from '../../../src/shared/reverse-changes.ts';
import { loadSampleBoard, sampleBoardTitle } from '../../design/samples.ts';

const checkout = fileURLToPath(new URL('../../../../../', import.meta.url));

export const bindDesignTools = (dataDir: string): DesignTools => createDesignTools(dataDir, {
  checkout, trashRecord, isId: value => appIdPattern.test(value), designPath, reverseChanges, loadSampleBoard, sampleBoardTitle,
});

type TrashPorts = Parameters<typeof createTrash>[1];
export function bindTrash(dataDir: string, { design, ...ports }:
  Omit<TrashPorts, 'checkout' | 'isId' | 'listDesignTrash'> & { design: Pick<ReturnType<typeof bindDesignTools>, 'listTrash' | 'settleTrash'> }): ReturnType<typeof createTrash> {
  return createTrash(dataDir, { ...ports, checkout,
    isId: (value): value is string => typeof value === 'string' && appIdPattern.test(value),
    async listDesignTrash(id) {
      return (await design.listTrash(id)).map(({ row, boardId, subtitle }) => ({ row, subtitle,
        settle: (purge, signal) => design.settleTrash(id, boardId, row, purge, signal),
      }));
    },
  });
}
