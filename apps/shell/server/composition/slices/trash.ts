import { fileURLToPath } from 'node:url';
import { createTrash, trashRecord } from '@jenzi/trash/server';
import { appIdPattern, appKind, appKindLabels, appPlatforms, platformFaces, type AppPlatform } from '../../../src/shared/contracts.ts';
import { createDesignTools, type DesignTools } from '@jenzi/design/server';
export { DesignUploadRefused, designCapabilities, previewShotRestartMessage, type DesignTools, type DesignTurn, type PreviewRenderer } from '@jenzi/design/server';
import { designPath } from '../../../src/shared/design.ts';
import { reverseChanges } from '../../../src/shared/reverse-changes.ts';
import { loadSampleBoard, sampleBoardTitle } from '../../design/samples.ts';

const checkout = fileURLToPath(new URL('../../../../../', import.meta.url));

export const bindDesignTools = (dataDir: string,
  readScreenAsset?: Parameters<typeof createDesignTools>[1]['readScreenAsset']): DesignTools => createDesignTools(dataDir, {
  checkout, trashRecord, isId: value => appIdPattern.test(value), designPath, reverseChanges, loadSampleBoard, sampleBoardTitle, readScreenAsset,
});

const isPlatform = (value: string): value is AppPlatform => Object.hasOwn(appPlatforms, value);

type TrashPorts = Parameters<typeof createTrash>[1];
export function bindTrash(dataDir: string, { design, ...ports }:
  Omit<TrashPorts, 'checkout' | 'isId' | 'kindLabel' | 'listDesignTrash'> & { design: Pick<ReturnType<typeof bindDesignTools>, 'listTrash' | 'settleTrash'> }): ReturnType<typeof createTrash> {
  return createTrash(dataDir, { ...ports, checkout,
    isId: (value): value is string => typeof value === 'string' && appIdPattern.test(value),
    kindLabel: platform => isPlatform(platform) ? appKindLabels[appKind(platformFaces(platform))] : platform,
    async listDesignTrash(id) {
      return (await design.listTrash(id)).map(({ row, boardId, subtitle }) => ({ row, subtitle,
        settle: (purge, signal) => design.settleTrash(id, boardId, row, purge, signal),
      }));
    },
  });
}
