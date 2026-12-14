import { expect, test } from 'vitest';
import { defaultTurnLimitMinutes, turnLimitMs } from '../server/turn-limit';

test('a chat turn is limited to 30 minutes by default', () => {
  expect(defaultTurnLimitMinutes).toBe(30);
  expect(turnLimitMs({})).toBe(30 * 60_000);
});

test('JENZI_TURN_LIMIT_MINUTES sets the limit and bad values fall back to the default', () => {
  expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: '45' })).toBe(45 * 60_000);
  for (const bad of ['', '0', '-3', 'abc', 'NaN', '1e9']) expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: bad })).toBe(30 * 60_000);
});
