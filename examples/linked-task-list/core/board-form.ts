// The shared Board item schema, typed field errors and pure form state machine.
// Both faces render this state; the trusted host revalidates with the same title rule.

import { maxTitleLength, taskTitle } from './logic.ts';
import type { BoardFieldErrors, BoardSubmitResult } from './ports.ts';

export const boardTitleField = 'title' as const;
export type BoardFormValues = { title: string };
export type BoardFormStatus = 'idle' | 'submitting' | 'retrying' | 'committed' | 'conflict' | 'denied';

export type BoardFormState = {
  values: BoardFormValues;
  errors: BoardFieldErrors;
  status: BoardFormStatus;
  summary: string | null;
  /** Kept across a transient failure so the retry replays the same request. */
  key: string | null;
  titleAtSubmit: string | null;
  itemId: string | null;
  attempt: number;
};

export const initialBoardForm: BoardFormState = {
  values: { title: '' }, errors: {}, status: 'idle', summary: null,
  key: null, titleAtSubmit: null, itemId: null, attempt: 0,
};

/** The one title rule, shared by the form and the host. */
export function validateBoardTitle({ title, titleLimit = maxTitleLength }: {
  title: unknown; titleLimit?: number;
}): { ok: true; title: string } | { ok: false; errors: BoardFieldErrors } {
  const normalized = taskTitle({ title, titleLimit });
  if (normalized === null) return { ok: false, errors: { title: `Enter a task title of 1–${titleLimit} characters.` } };
  return { ok: true, title: normalized };
}

export type BoardFormEvent =
  | { type: 'change'; title: string }
  | { type: 'submit'; key: string; titleLimit?: number }
  | { type: 'result'; result: BoardSubmitResult }
  | { type: 'transient' }
  | { type: 'retry' }
  | { type: 'reset' };

export type BoardFormEffect = { type: 'send' | 'retry'; key: string; title: string };

/** Move the form one step. Returns the next state and at most one request effect. */
export function reduceBoardForm({ state, event }: {
  state: BoardFormState; event: BoardFormEvent;
}): { state: BoardFormState; effect: BoardFormEffect | null } {
  switch (event.type) {
    case 'change':
      return { state: { ...state, values: { title: event.title }, errors: {} }, effect: null };
    case 'submit': {
      if (state.status === 'submitting' || state.status === 'retrying') return { state, effect: null };
      const checked = validateBoardTitle({ title: state.values.title, titleLimit: event.titleLimit });
      if (!checked.ok) {
        return { state: { ...state, errors: checked.errors, status: 'idle', key: null, titleAtSubmit: null,
          summary: 'Check the highlighted field.' }, effect: null };
      }
      return {
        state: { ...state, errors: {}, status: 'submitting', key: event.key, titleAtSubmit: checked.title,
          summary: null, itemId: null, attempt: state.attempt + 1 },
        effect: { type: 'send', key: event.key, title: checked.title },
      };
    }
    case 'result': {
      const result = event.result;
      if (result.status === 'committed') {
        return { state: { ...state, errors: {}, status: 'committed', key: null, titleAtSubmit: null,
          itemId: result.itemId, summary: null }, effect: null };
      }
      if (result.status === 'invalid') {
        return { state: { ...state, errors: result.fields, status: 'idle', key: null, titleAtSubmit: null,
          summary: result.formError ?? 'Check the highlighted field.' }, effect: null };
      }
      if (result.status === 'denied') {
        return { state: { ...state, status: 'denied', key: null, titleAtSubmit: null,
          summary: result.reason === 'forbidden' ? 'This account cannot add Board items.' : 'This Board is not available.' },
        effect: null };
      }
      return { state: { ...state, status: 'conflict', key: null, titleAtSubmit: null, summary: result.message },
        effect: null };
    }
    case 'transient': {
      if (!state.key || !state.titleAtSubmit || (state.status !== 'submitting' && state.status !== 'retrying')) {
        return { state, effect: null };
      }
      return { state: { ...state, status: 'retrying', summary: 'The Board did not answer. Retry sends the same request.' },
        effect: null };
    }
    case 'retry': {
      if (state.status !== 'retrying' || !state.key || !state.titleAtSubmit) return { state, effect: null };
      return { state: { ...state, status: 'submitting', attempt: state.attempt + 1, summary: null },
        effect: { type: 'retry', key: state.key, title: state.titleAtSubmit } };
    }
    case 'reset':
      return { state: initialBoardForm, effect: null };
  }
}
