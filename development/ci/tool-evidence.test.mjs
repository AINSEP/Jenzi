import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import evidence from './tool-evidence.mjs';

test('only final passing attempts add a deduplicated exact ID and scope', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-evidence-'));
  const out = join(dir, 'covered-tools.json');
  const previous = process.env.JENZI_TOOL_EVIDENCE;
  process.env.JENZI_TOOL_EVIDENCE = out;
  t.after(async () => {
    if (previous === undefined) delete process.env.JENZI_TOOL_EVIDENCE;
    else process.env.JENZI_TOOL_EVIDENCE = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const log = (testId, attempt, id) => ({ type: 'test:log', data: { testId, message: 'jenzi-tool-proof', data: { id, scope: 'lobby', attempt } } });
  const finish = (testId, attempt, passed, directive = {}) => ({ type: passed ? 'test:pass' : 'test:fail', data: { testId, details: { attempt }, ...directive } });
  for await (const _ of evidence([
    log(1, 0, 'failed-retry'), finish(1, 0, false),
    log(1, 1, 'saved-tool'), log(1, 1, 'saved-tool'), finish(1, 1, true),
    log(2, 0, 'todo-tool'), finish(2, 0, true, { todo: true }),
    log(3, 0, 'skipped-tool'), finish(3, 0, true, { skip: true }),
    log(4, 0, 'expected-failure'), finish(4, 0, true, { expectFailure: true }),
    log(5, 0, 'no-final-result'),
  ])) assert.fail('Evidence reporter must not publish raw test output');
  assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), [{ id: 'saved-tool', scope: 'lobby' }]);
});
