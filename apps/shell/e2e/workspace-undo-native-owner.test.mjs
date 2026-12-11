import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const a = 'web/src/a.js', b = 'web/src/b.js', d = 'web/src/d.js';
const source = text => 'export default ' + JSON.stringify(text) + ';';
const write = (path, value) => ({ toolId: 'workspace.write_files', input: { files: { [path]: source(value) } } });

test('Undo preserves native owner edits even while an AI turn is running', { timeout: 150_000 }, async t => {
  const { call, profile, turn } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-job2') });
  const { id } = await call('apps.create', { name: 'Native owner edit fixture', platform: 'react' });
  const read = () => call('workspace.read_source', { id });
  const list = () => call('workspace.turns', { id });
  const undo = turnId => call('workspace.undo_turn', { id, turnId });
  const nativeSave = (path, value) => writeFile(join(profile, id, 'files', path), source(value));
  await call('workspace.write_files', { id, revision: (await read()).revision,
    files: { 'web/src/main.jsx': 'export {};', [a]: source('initial A'), [b]: source('initial B'), [d]: source('initial D') } });

  const finished = write(a, 'finished AI edit');
  toolOutput((await turn([finished], id)).results[0], finished.toolId);
  const [firstTurn] = await list();
  await nativeSave(a, 'owner changed A after the turn');
  const afterNative = await read();
  assert.deepEqual((await undo(firstTurn.turnId)).conflicts, [a]);
  assert.deepEqual(await read(), afterNative);
  t.diagnostic('A native owner edit after the AI turn correctly blocked undo without writing.');

  const checkpoint = 'native-owner-saved';
  const first = 'AI wrote A first';
  const steps = [
    write(a, first),
    { toolId: 'workspace.read', input: {}, read: true, waitForFixture: checkpoint },
    write(d, 'AI wrote D second'),
  ];
  const running = turn(steps, id);
  await Promise.race([(async () => {
    for (const until = Date.now() + 40_000;;) {
      try {
        if (await readFile(join(profile, id, 'files', a), 'utf8') === source(first)) return;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (Date.now() >= until) assert.fail('The first AI write was not saved');
      await delay(40);
    }
  })(), running.then(() => assert.fail('The AI finished before the native owner edit'))]);
  await nativeSave(a, 'owner changed A during the turn');
  await nativeSave(b, 'owner changed unrelated B during the turn');
  await writeFile(join(dirname(profile), checkpoint), '');
  const finishedSteps = (await running).results;
  toolOutput(finishedSteps[0], steps[0].toolId);
  toolOutput(finishedSteps[2], steps[2].toolId);

  const before = await read();
  assert.equal(before.files[a], source('owner changed A during the turn'));
  assert.equal(before.files[b], source('owner changed unrelated B during the turn'));
  const [secondTurn] = await list();
  const result = await undo(secondTurn.turnId);
  const after = await read();
  t.diagnostic(JSON.stringify({
    changes: secondTurn.changes.map(({ path, interleaved }) => ({ path, interleaved: Boolean(interleaved) })),
    conflicts: result.conflicts, before: { files: before.files, generation: before.revision.generation },
    after: { files: after.files, generation: after.revision.generation },
  }));
  assert.deepEqual({ conflicts: result.conflicts, snapshot: after }, { conflicts: [a], snapshot: before },
    'Undo must keep native owner edits and must not advance the revision when they overlap the AI turn.');
});
