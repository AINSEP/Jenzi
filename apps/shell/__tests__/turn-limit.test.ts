import { expect, test, vi } from 'vitest';
import { startTurnWatchdog, turnLimitMs, whileToolRuns } from '../server/turn-limit';

test('active work has no absolute cutoff unless the owner sets one', () => {
  expect(turnLimitMs({})).toBeUndefined();
  expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: '30' })).toBe(30 * 60_000);
});

test('JENZI_TURN_LIMIT_MINUTES sets the limit and malformed explicit values keep the bounded fallback', () => {
  expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: '45' })).toBe(45 * 60_000);
  for (const bad of ['', '0', '-3', 'abc', 'NaN', '1e9']) expect(turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: bad })).toBe(30 * 60_000);
});

test('progress extends the idle window but cannot move the absolute turn deadline', () => {
  vi.useFakeTimers();
  const turn = startTurnWatchdog({ requestSignal: new AbortController().signal, turnLimit: turnLimitMs({ JENZI_TURN_LIMIT_MINUTES: '30' }) });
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

const idleLimit = 3 * 60_000;

test('silence aborts an idle turn while a finished turn ignores late activity', () => {
  vi.useFakeTimers();
  const options = { requestSignal: new AbortController().signal, turnLimit: turnLimitMs({}) };
  const idle = startTurnWatchdog(options);
  const done = startTurnWatchdog(options);
  try {
    done.stop();
    done.onProgress();
    vi.advanceTimersByTime(idleLimit - 1);
    expect(idle.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(idle.signal.reason.message).toMatch(/no progress for three minutes/);
    expect(done.signal.aborted).toBe(false);
  } finally {
    idle.stop();
    done.stop();
    vi.useRealTimers();
  }
});

test('a Jenzi tool still running (an npm test, an install, an owner card) keeps the turn alive until it settles', async () => {
  vi.useFakeTimers();
  const turn = startTurnWatchdog({ requestSignal: new AbortController().signal, turnLimit: turnLimitMs({}) });
  try {
    let finish!: (value: string) => void;
    const running = whileToolRuns(turn.onProgress, () => new Promise<string>(resolve => { finish = resolve; }));
    vi.advanceTimersByTime(4 * idleLimit);
    expect(turn.signal.aborted).toBe(false);
    finish('done');
    await expect(running).resolves.toBe('done');
    vi.advanceTimersByTime(idleLimit);
    expect(turn.signal.reason.message).toMatch(/no progress/);
  } finally {
    turn.stop();
    vi.useRealTimers();
  }
});
