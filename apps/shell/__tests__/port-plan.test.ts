import { afterEach, beforeEach, expect, test } from 'vitest';
import { createPortPlan } from '../server/port-plan.ts';

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = { JENZI_PORT: process.env.JENZI_PORT, JENZI_PORT_RANGE: process.env.JENZI_PORT_RANGE };
  delete process.env.JENZI_PORT;
  delete process.env.JENZI_PORT_RANGE;
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// Owner 12-10: the phone preview runs Metro like `expo start --lan` on 5418, so the QR is exp://<lan-ip>:5418.
test('the owner’s default plan pins Metro to 5418 and keeps the phone Board off it', () => {
  const plan = createPortPlan();
  expect([...plan.candidates('Metro')]).toEqual([5418]);
  const board = [...plan.candidates('phone board')];
  expect(board[0]).toBe(5419);
  expect(board).not.toContain(5418);
});
