import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSuite } from './suite-plan.mjs';

test('CI suite ignores evals on every shard', () => {
  const files = planSuite(3).flatMap(shard => shard.files);
  assert.ok(files.includes('apps/shell/e2e/sqlite-trace.test.mjs'));
  assert.ok(files.includes('development/ci/suite-plan.test.mjs'));
  assert.deepEqual(files.filter(file => file.startsWith('evals/')), []);
});
