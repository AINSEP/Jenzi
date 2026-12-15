import { expect, test, vi } from 'vitest';
import { defaultTurnLimitMinutes, startTurnWatchdog, turnLimitMs } from '../server/turn-limit';

test('a chat turn is limited to 30 minutes by default', () => {
  expect(defaultTurnLimitMinutes).toBe(30);
  expect(turnLimitMs({})).toBe(30 * 60_000);
});

test('JENZI_TURN_LIMIT_MINUTES sets the limit and bad values fall back to the default', () => {
  expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: '45' })).toBe(45 * 60_000);
  for (const bad of ['', '0', '-3', 'abc', 'NaN', '1e9']) expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: bad })).toBe(30 * 60_000);
});

test('progress extends the idle window but cannot move the absolute turn deadline', () => {
  vi.useFakeTimers();
  const turn = startTurnWatchdog({ requestSignal: new AbortController().signal, turnLimit: turnLimitMs({}) });
  try {
    for (let minute = 1; minute < 30; minute++) {
      vi.advanceTimersByTime(60_000);
      turn.onProgress();
    }
    vi.advanceTimersByTime(59_999);
    expect(turn.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(turn.signal.reason.message).toMatch(/longer than 30 minutes/);
    turn.onProgress();
    turn.stop();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    turn.stop();
    vi.useRealTimers();
  }
});

test('silence aborts an idle turn while a finished turn ignores late activity', () => {
  vi.useFakeTimers();
  const options = { requestSignal: new AbortController().signal, turnLimit: turnLimitMs({}) };
  const idle = startTurnWatchdog(options);
  const done = startTurnWatchdog(options);
  try {
    done.stop();
    done.onProgress();
    vi.advanceTimersByTime(180_000);
    expect(idle.signal.reason.message).toMatch(/no progress for three minutes/);
    expect(done.signal.aborted).toBe(false);
  } finally {
    idle.stop();
    done.stop();
    vi.useRealTimers();
  }
});
