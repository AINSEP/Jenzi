import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/job2');
const a = 'web/src/a.js', b = 'web/src/b.js', c = 'web/src/c.js';
const source = text => 'export default ' + JSON.stringify(text) + ';';
const write = files => ({ toolId: 'workspace.write_files', input: { files } });
const undo = turnId => ({ toolId: 'workspace.undo_turn', input: { turnId } });
const turns = { toolId: 'workspace.turns', input: {}, read: true };

test("undo reverses only the AI turn and keeps the owner's edit", { timeout: 200_000 }, async t => {
  const { url, call, page, profile, send, turn } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Source Undo fixture', platform: 'react' });
  const read = () => call('workspace.read_source', { id });
  const list = () => call('workspace.turns', { id });
  const save = async (path, content) => call('workspace.save_file', { id, path, content, revision: (await read()).revision });
  await call('workspace.write_files', { id, revision: (await read()).revision, files: { 'web/src/main.jsx': 'export {};', [a]: source('A'), [b]: source('B') } });

  // Exercise a real native write and pause the fixture between two typed writes
  // so the owner save is deterministic. Only this scratch engine is patched.
  const checkpoint = join(dirname(profile), 'owner-saved');
  const ready = join(dirname(profile), 'first-write');
  const cli = join(dirname(profile), 'bin', 'claude');
  const fixture = await readFile(cli, 'utf8');
  // Use the delegated write trace, not the separate search-tool trace.
  const marker = '\n        record({ target, toolId, input, result, wire: name, readToolResultPages });';
  assert.equal(fixture.split(marker).length, 2);
  await writeFile(cli, fixture.replace(marker, marker + `
        if (input.files?.[${JSON.stringify(a)}] === ${JSON.stringify(source('first AI write'))}) {
          writeFileSync(${JSON.stringify(ready)}, '');
          for (const until = Date.now() + 45_000;;) {
            try { readFileSync(${JSON.stringify(checkpoint)}); break; }
            catch (error) { if (error.code !== 'ENOENT' || Date.now() >= until) throw error; }
            await wait(40);
          }
        }
        if (input.path === ${JSON.stringify(a)}) {
          const path = ${JSON.stringify(c)}, content = ${JSON.stringify(source('AI created C'))};
          const toolUseId = randomUUID();
          emit({ type: 'assistant', session_id: session, message: {
            id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: toolUseId, name: 'Write', input: { file_path: path, content } }],
          } });
          writeFileSync(path, content);
          emit({ type: 'user', session_id: session, message: { role: 'user',
            content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'File created', is_error: false }],
          } });
        }
  `));

  const ai = [write({ [a]: source('AI edited A') }), { toolId: 'workspace.read', input: { path: a }, read: true }];
  const first = await turn(ai, id);
  toolOutput(first.results[0], ai[0].toolId);
  assert.equal((await read()).files[c], source('AI created C'));
  proveTool(t, 'workspace.write_files', 'workspace');
  await save(b, source('Owner edited B'));
  const before = await read();
  const [firstTurn] = await list();
  assert.deepEqual(firstTurn.changes.map(change => change.path), [a, c]);
  assert.deepEqual(JSON.parse((await readFile(join(profile, id, 'turns.jsonl'), 'utf8')).trim()), firstTurn);
  const route = '/workspace?app=' + id;
  const owner = await page(route + '&tab=diff');
  const undoResponse = owner.waitForResponse(response => response.url().endsWith('/api/tools/call') &&
    response.request().postDataJSON()?.tool === 'workspace.undo_turn');
  await owner.getByRole('button', { name: 'Undo', exact: true }).click({ timeout: 10_000 });
  const response = await undoResponse;
  assert.equal(response.status(), 200);
  assert.deepEqual((await response.json()).needsDelete, [c]);
  const restored = await read();
  assert.equal(restored.revision.generation, before.revision.generation + 1);
  assert.deepEqual(restored.files, { ...before.files, [a]: source('A') });

  const deleteStep = { toolId: 'workspace.delete_files', input: { paths: [c] } };
  const deletion = send(owner, [deleteStep], 'Delete the file created by the AI');
  const card = owner.frameLocator('iframe[title="Confirm action"]');
  await Promise.race([card.getByText(c, { exact: true }).waitFor({ timeout: 25_000 }),
    deletion.then(() => assert.fail('Delete completed without an owner confirmation card'))]);
  await card.getByRole('button', { name: 'Deny', exact: true }).click();
  await deletion;
  assert.deepEqual(await read(), restored, 'Denying deletion must not change files or revision');

  const conflictEdit = write({ [a]: source('Second AI edit'), [b]: source('AI edited B') });
  toolOutput((await turn([conflictEdit], id)).results[0], conflictEdit.toolId);
  const [secondTurn] = await list();
  await save(a, source('Owner edited A after the turn'));
  const beforeConflict = await read();
  const deniedUndo = undo(secondTurn.turnId);
  const conflict = toolOutput((await turn([deniedUndo], id)).results[0], deniedUndo.toolId);
  assert.deepEqual(conflict.conflicts, [a]);
  assert.deepEqual(await read(), beforeConflict, 'Undo conflict must change neither file nor revision');

  const steps = [write({ [a]: source('first AI write'), [b]: source('other AI write') }),
    { toolId: 'workspace.read', input: {}, read: true }, write({ [a]: source('last AI write') })];
  const interleaved = turn(steps, id);
  await Promise.race([(async () => {
    for (const until = Date.now() + 30_000;;) {
      try { await readFile(ready); break; }
      catch (error) { if (error.code !== 'ENOENT' || Date.now() >= until) throw error; }
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  })(), interleaved.then(() => assert.fail('AI turn finished before the owner save'))]);
  await save(a, source('Owner saved between AI writes'));
  await save(c, source('Owner edited a file the AI did not touch this turn'));
  await writeFile(checkpoint, '');
  toolOutput((await interleaved).results[2], steps[2].toolId);
  const beforeInterleavedUndo = await read();
  const [thirdTurn] = await list();
  assert.deepEqual(thirdTurn.changes.map(({ path }) => path), [a, b], 'Do not include an unrelated mid-turn owner save');
  const interleavedUndo = undo(thirdTurn.turnId);
  const blocked = toolOutput((await turn([interleavedUndo], id)).results[0], interleavedUndo.toolId);
  assert.deepEqual(blocked.conflicts, [a]);
  assert.deepEqual(await read(), beforeInterleavedUndo, 'An interleaved save must block all inverse writes');

  const beforeLatest = await read();
  const latest = write({ [a]: source('Final AI edit') });
  toolOutput((await turn([latest], id)).results[0], latest.toolId);
  const caller = await page(route + '&tab=code');
  const last = await send(caller, [turns, undo('$step0.0.turnId'), { toolId: 'apps.open', input: { appId: id, tab: 'Diff' } }], 'Undo the latest AI turn');
  assert.equal(toolOutput(last.results[0], 'workspace.turns')[0].changes[0].path, a);
  proveTool(t, 'workspace.turns', 'workspace');
  assert.deepEqual(toolOutput(last.results[1], 'workspace.undo_turn').conflicts, []);
  assert.deepEqual((await read()).files, beforeLatest.files);
  proveTool(t, 'workspace.undo_turn', 'workspace');
  assert.deepEqual(last.events.at(-2), { kind: 'window', data: { type: 'navigate', route: route + '&tab=diff', actor: 'agent' } });
  await caller.waitForURL(url + route + '&tab=diff');
  proveTool(t, 'apps.open', 'workspace');
  await caller.getByRole('tabpanel', { name: 'Diff' }).getByText('Final AI edit', { exact: false }).waitFor();
  const beforeDelete = await read();
  const approved = send(caller, [deleteStep], 'Delete the file after reviewing its path');
  const deleteCard = caller.frameLocator('iframe[title="Confirm action"]');
  await deleteCard.getByText(c, { exact: true }).waitFor({ timeout: 25_000 });
  await deleteCard.getByRole('button', { name: 'Allow once', exact: true }).click();
  assert.deepEqual(toolOutput((await approved).results[0], deleteStep.toolId).deleted, [c]);
  const afterDelete = await read();
  assert.equal(afterDelete.revision.generation, beforeDelete.revision.generation + 1);
  const { [c]: removed, ...remaining } = beforeDelete.files;
  assert.ok(removed);
  assert.deepEqual(afterDelete.files, remaining);
  proveTool(t, 'workspace.delete_files', 'workspace');
  t.diagnostic('One new revision restored A, preserved B and kept C. Denial and both conflicts wrote nothing. Chat undo landed on Diff. Approved deletion used one new revision.');
});
