import assert from 'node:assert/strict';
import { opencodeEvalCase } from '../../features/chat/src/contract.ts';

/**
 * Reject arbitrary or multi-turn OpenCode files.
 * The only reviewed case is the checked-in one-turn `react-todo` web React case.
 *
 * @param {{ scenario: string, cases: { id: string, turns: unknown[] }[] }} plan
 * @throws {AssertionError} when the file is not the exact approved case
 */
export function assertOpenCodePlan({ scenario, cases }) {
  assert.equal(scenario, opencodeEvalCase.scenario, 'OpenCode is bound to the checked-in web-react scenario');
  assert.equal(cases.length, 1, 'OpenCode runs exactly the one-turn react-todo case');
  assert.equal(cases[0].id, opencodeEvalCase.id);
  assert.equal(cases[0].turns.length, 1, 'OpenCode runs exactly one turn');
}
