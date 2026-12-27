import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { createSecrets } from '@jenzi/secrets/server';
import { appIdPattern } from '../../../src/shared/contracts.ts';

export type { SecretMetadata } from '@jenzi/secrets/server';

export const bindSecrets = (dataDir: string, listApps: () => Promise<readonly { id: string }[]>,
  reporter?: Pick<ErrorReporter, 'record'>) => createSecrets(dataDir, {
  reporter,
  listProjectIds: async () => (await listApps()).map(({ id }) => id),
  isId: (value): value is string => typeof value === 'string' && appIdPattern.test(value),
});
