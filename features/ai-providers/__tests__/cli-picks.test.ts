import { expect, it } from 'vitest';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { defaultExecution, reconcileKeepingCliPicks } from '../src/react/hooks.ts';

const config = (localCli: ExecutionConfig['localCli']): ExecutionConfig => ({ ...defaultExecution, localCli });

it('keeps the other CLIs’ picks when the saved settings are read back', () => {
  const current = config({ agentId: 'claude', modelByAgentId: { codex: 'codex-mine', claude: 'claude-mine' },
    reasoningByAgentId: { codex: 'high', claude: 'low' } });
  const loaded = config({ agentId: 'claude', modelByAgentId: { claude: 'claude-newer' } });
  expect(reconcileKeepingCliPicks({ current, loaded }).localCli).toEqual({ agentId: 'claude',
    modelByAgentId: { codex: 'codex-mine', claude: 'claude-newer' }, reasoningByAgentId: { codex: 'high' } });
});
