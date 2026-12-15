import { createAppDirectory } from '@jenzi/apps/server';
import { vueAppFiles } from '../../starter.ts';
import { withCodeChecks } from '../../app-code-checks.ts';
import { addAppTestLayout } from '../../app-test-layout.ts';
import { provisionLinkedStarter } from './preview.ts';

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  starters: { linked: async () => addAppTestLayout(withCodeChecks(await provisionLinkedStarter())), vue: () => addAppTestLayout(withCodeChecks(vueAppFiles)) }, invalid,
});
