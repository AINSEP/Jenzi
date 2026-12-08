import { createAppDirectory } from '@jenzi/apps/server';
import { linkedStarterFiles } from '../../linked.ts';

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  provisionStarter: linkedStarterFiles, invalid,
});
