import { expect, it } from 'vitest';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { defaultExecution, reconcileKeepingCliPicks } from '../../../features/ai-providers/src/react/hooks.ts';
import { pickedLocalCli } from '../../../features/chat/src/react/hooks.ts';

const codex = { agentId: 'codex', modelByAgentId: { codex: 'codex-mine' }, reasoningByAgentId: { codex: 'high' } };
const config = (localCli: ExecutionConfig['localCli']): ExecutionConfig => ({ ...defaultExecution, localCli });

it('gives each CLI its own model and effort back after switching away and back', () => {
  // The picker sends the clicked CLI's default model.
  let cli = pickedLocalCli(codex, 'codex', { agentId: 'claude', model: 'claude-default', reasoning: 'medium' });
  cli = pickedLocalCli(cli, 'claude', { agentId: 'claude', model: 'claude-mine', reasoning: 'low' });
  cli = pickedLocalCli(cli, 'claude', { agentId: 'codex', model: 'codex-default', reasoning: 'medium' });
  expect(cli).toEqual({ agentId: 'codex', modelByAgentId: { codex: 'codex-mine', claude: 'claude-mine' },
    reasoningByAgentId: { codex: 'high', claude: 'low' } });
});

it('keeps the other CLIs’ picks when the saved settings are read back', () => {
  const current = config({ agentId: 'claude', modelByAgentId: { codex: 'codex-mine', claude: 'claude-mine' },
    reasoningByAgentId: { codex: 'high', claude: 'low' } });
  const loaded = config({ agentId: 'claude', modelByAgentId: { claude: 'claude-newer' } });
  expect(reconcileKeepingCliPicks({ current, loaded }).localCli).toEqual({ agentId: 'claude',
    modelByAgentId: { codex: 'codex-mine', claude: 'claude-newer' }, reasoningByAgentId: { codex: 'high' } });
});
