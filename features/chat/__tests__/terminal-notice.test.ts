import { expect, test } from 'vitest';
import { failureForDisplay, withFailureNotice } from '../src/terminal-notice.ts';

test('the rendered failure retains a provider reason and adds one retry hint without changing its receipt', () => {
  const reason = { kind: 'status', code: 'run_terminal', label: 'Sign in first.', detail: 'Session expired.' } as const;
  const reply = { id: 'a', role: 'assistant', content: '', runStatus: 'failed', events: [reason] } as const;
  const visible = failureForDisplay({ ...reply, events: [reason] });
  expect(visible.events).toEqual([{ ...reason, detail: expect.stringMatching(/Session expired\. Try again/) }]);
  expect(reason.detail).toBe('Session expired.');
  expect(failureForDisplay(visible)).toBe(visible);
});

test('a failed turn shows the engine reason and a retry hint in the chat', () => {
  const events = withFailureNotice({ status: 'failed', error: 'The engine made no progress for three minutes.', events: [{ kind: 'text', text: 'hi' }] as never });
  expect(events.at(-1)).toMatchObject({ kind: 'status', code: 'run_terminal', label: 'The engine made no progress for three minutes.' });
  expect((events.at(-1) as { detail?: string }).detail).toMatch(/try again/i);
  expect(events).toHaveLength(2);
});

test('keeps an existing terminal notice and adds nothing for success or cancellation', () => {
  const own = [{ kind: 'status', code: 'run_terminal', label: 'Not logged in.' }] as never;
  expect(withFailureNotice({ status: 'failed', error: 'x', events: own })).toBe(own);
  expect(withFailureNotice({ status: 'completed', events: [] })).toEqual([]);
  expect(withFailureNotice({ status: 'canceled', error: 'The chat request was cancelled.' })).toEqual([]);
});
