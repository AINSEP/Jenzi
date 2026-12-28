import { expect, it } from 'vitest';
import { pickedLocalCli } from '../src/react/hooks.ts';

const codex = { agentId: 'codex', modelByAgentId: { codex: 'codex-mine' }, reasoningByAgentId: { codex: 'high' } };

it('gives each CLI its own model and effort back after switching away and back', () => {
  // The picker sends the clicked CLI's default model.
  let cli = pickedLocalCli(codex, 'codex', { agentId: 'claude', model: 'claude-default', reasoning: 'medium' });
  cli = pickedLocalCli(cli, 'claude', { agentId: 'claude', model: 'claude-mine', reasoning: 'low' });
  cli = pickedLocalCli(cli, 'claude', { agentId: 'codex', model: 'codex-default', reasoning: 'medium' });
  expect(cli).toEqual({ agentId: 'codex', modelByAgentId: { codex: 'codex-mine', claude: 'claude-mine' },
    reasoningByAgentId: { codex: 'high', claude: 'low' } });
});
