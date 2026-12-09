import { createAppDirectory } from '@jenzi/apps/server';
import { vueAppFiles } from '../../starter.ts';
import { provisionLinkedStarter } from './preview.ts';

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  starters: { linked: provisionLinkedStarter, vue: () => vueAppFiles }, invalid,
});
