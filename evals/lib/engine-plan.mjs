import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { opencodeEvalModel } from '../../features/chat/src/contract.ts';

const shellRequire = createRequire(new URL('../../apps/shell/package.json', import.meta.url));
export const preferredModels = {
  codex: 'gpt-6.2-sol',
  claude: 'claude-sonnet-5-5',
  antigravity: 'Gemini 4 Neon (High)',
  opencode: opencodeEvalModel,
};

/** Only Codex permits the first concrete alternative when its preferred model is absent. */
export function preferredOption(engine, models) {
  if (engine === 'antigravity') {
    // agy returns a native ID and a separate display label. Never synthesize a slug from the label.
    const neon = models.filter(row => /^(?:Gemini )?4 Neon (?:High|\(High\))$/i.test(row.label?.trim()));
    assert.ok(neon.length < 2, 'Ambiguous Neon High models. Pass an exact advertised agy --model ID.');
    return neon[0];
  }
  return models.find(option => option.id === preferredModels[engine]) ?? (engine === 'codex' ? models[0] : undefined);
}

/** Check the full case before spending a turn. Use the same concrete IDs and effort rules as the dock. */
export function planSelections({ engine, agents, item, requestedModel }) {
  const agent = agents.find(row => row.id === engine);
  assert.ok(agent?.available, `${engine} is unavailable in Jenzi`);
  assert.ok(agent.authStatus !== 'missing' && (engine !== 'claude' || agent.authStatus === 'ok'),
    `Sign in to ${engine} on the owner’s Mac before this eval`);
  const { concreteModelOptions, modelReasoningOptions } = shellRequire('@jini-ai/agent-runtime/model-selection');
  const models = concreteModelOptions(agent);
  assert.ok(models.length, `No concrete models for ${engine} in the UI picker`);
  const pinned = engine === 'antigravity' && requestedModel;
  return item.turns.map(turn => {
    assert.ok(!pinned || !turn.model, 'A pinned agy model cannot switch models');
    const option = pinned ? models.find(row => row.id === pinned) : turn.model === 'second' ? models[1]
      : turn.model === 'first' ? models[0] : preferredOption(engine, models);
    assert.ok(option, `The ${engine} picker did not offer ${pinned || turn.model || preferredModels[engine]}`);
    // Antigravity encodes effort in the model ID. OpenCode admits no effort override.
    const efforts = modelReasoningOptions({ agent, model: option }).filter(row => row.id !== 'default');
    const reasoning = item.reasoning ?? (engine === 'claude' && !turn.model ? 'medium'
      : turn.model && engine !== 'opencode' ? efforts.find(row => row.id === 'medium')?.id ?? efforts[0]?.id : undefined);
    const effort = efforts.find(row => row.id === reasoning);
    if (reasoning) assert.ok(effort, `${option.id} does not offer ${reasoning} effort`);
    return { engine, models, model: option.id, reasoning, effortLabel: effort?.label };
  });
}
