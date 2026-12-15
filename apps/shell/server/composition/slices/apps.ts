import { createAppDirectory } from '@jenzi/apps/server';
import { phoneStarter, vueAppFiles } from '../../starter.ts';
import { withCodeChecks } from '../../app-code-checks.ts';
import { addAppTestLayout } from '../../app-test-layout.ts';
import { provisionLinkedStarter } from './preview.ts';

export const newPhoneStarter = () => ({ starter: addAppTestLayout(withCodeChecks(phoneStarter)) });

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  starters: { linked: async () => addAppTestLayout(withCodeChecks(await provisionLinkedStarter())), vue: () => addAppTestLayout(withCodeChecks(vueAppFiles)) }, invalid,
});
