import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';

import { presets } from './vendor.ts';

export const settingsPath = '/api/ai-providers/settings';
const [initial] = presets;
if (!initial) throw new Error('Jini has no fixed API-key provider presets.');
export const defaultProviderId = initial.id;
export const defaultExecution: ExecutionConfig = {
  mode: 'local-cli',
  localCli: { agentId: null },
  byok: { providerId: defaultProviderId, protocol: initial.protocol, baseUrl: initial.baseUrl, model: '', apiKey: '' },
};
