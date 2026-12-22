import assert from 'node:assert/strict';
import { test } from 'vitest';
import { plainErrorRow } from '../src/react/error-wording.ts';

const reference = 'ERR-0000-1111-2222-3333';

test('a recorded incident reads in plain words and keeps its reference', () => {
  const entry = (step: string) => `[incident] ${step} failed\nApp: ledger\ncorrelationId: ${reference}`;
  assert.deepEqual(plainErrorRow(entry('Execute action'), 'en'),
    { summary: 'Jenzi could not finish this step: Run an action', scope: 'Reference ' + reference });
  assert.equal(plainErrorRow(entry('workspace.write_files (Could not save the batch.)'), 'en').summary,
    'Jenzi could not finish this step: Could not save the batch.');
  assert.deepEqual(plainErrorRow('[assistant] agent daemon unreachable', 'en'), {});
});
