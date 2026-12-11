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

// TASKS 12-10: the owner's shell starts with `JENZI_PORT=5410 JENZI_PORT_RANGE=5410-5419`, and Metro came up on 5419.
// Naming the default range is still the owner's plan; only a different range or shell port is a scratch plan.
test('the owner’s plan pins Metro to 5418 when the default range is named explicitly', () => {
  expect([...createPortPlan(5410, '5410-5419').candidates('Metro')]).toEqual([5418]);
  expect([...createPortPlan(5460, '5460-5469').candidates('Metro')][0]).toBe(5469);
  expect(createPortPlan(5411, '5410-5419').ownerDefaults).toBe(false);
});
