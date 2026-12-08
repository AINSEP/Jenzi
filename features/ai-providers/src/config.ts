import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';

import { endpoints } from './vendor.ts';

export const settingsPath = '/api/ai-providers/settings';
export const defaultExecution: ExecutionConfig = {
  mode: 'local-cli',
  localCli: { agentId: 'claude' },
  byok: { providerId: 'anthropic', protocol: 'anthropic', baseUrl: endpoints.anthropic, model: '', apiKey: '' },
};
