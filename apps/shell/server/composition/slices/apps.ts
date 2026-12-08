import { createAppDirectory } from '@jenzi/apps/server';
import { provisionLinkedStarter } from './preview.ts';

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  provisionStarter: provisionLinkedStarter, invalid,
});
