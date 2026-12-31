import { expect, it } from 'vitest';
import { redactPreviewMessage } from '../src/shared/preview-errors.mjs';

it('handles backtick session labels and preserves ordinary identifiers', () => {
  const ordinary = '`sessionCount`: 4, `subsession`=active';
  expect(redactPreviewMessage(ordinary, 500)).toBe(ordinary);
  expect(redactPreviewMessage('`user_session`: `fixture value`, `session`=example', 500))
    .toBe('`user_session`: [redacted], `session`=[redacted]');
});
