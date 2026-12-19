import assert from 'node:assert/strict';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { templateModulesReady } from '../../features/preview/src/server/linked.ts';
import { evalProfilePrefix } from '../../features/chat/src/contract.ts';
import { acknowledgeMockups, checkNoGeneratedTests, checkPlanningTools, checkReview, recordStep, rotation } from './test-app-plan.mjs';
import { installCapture, reviewScreens, checkStoredPicture } from './test-app-capture.mjs';
import { ownerActions } from './test-app-actions.mjs';
import { planSelections } from './engine-plan.mjs';
import { pick, sendTurn } from './chat-check.mjs';
import { currentWeb, delegatedTools, requireScopedTurn } from './journey.mjs';
import { currentPhone, checkBundle } from './checks.mjs';
import { observePhoneSetup } from './phone-setup.mjs';

const webPath = 'web/src/App.jsx';
const mobilePath = 'mobile/src/App.tsx';
const revision = source => source.revision.revisionId;
const mockups = board => board.screens.map(({ id, title, frame, html }) => ({ id, title, frame, html }));

async function checkCounter(page, app, source, reset) {
  const frame = await currentWeb(page, app, source);
  await frame.getByRole('heading', { name: 'Orchard', exact: true }).waitFor();
  const value = async n => {
    await frame.locator('output').filter({ hasText: new RegExp('^\\s*' + n + '\\s*$') }).waitFor();
  };
  await value(0);
  await frame.getByRole('button', { name: 'Add apple', exact: true }).click();
  await value(1);
  if (reset) {
    await frame.getByRole('button', { name: 'Reset', exact: true }).click();
    await value(0);
  }
}

async function undoEdit({ call, page }, id, before, after) {
  const [edit] = await call('workspace.turns', { id });
  assert.ok(edit.turnId && !edit.untrackedNativeEdit && !edit.undone);
  assert.deepEqual(edit.changes.map(change => change.path), [webPath]);
  const [change] = edit.changes;
  assert.ok(!change.unverified && !change.interleaved);
  assert.equal(change.before, before.files[webPath]);
  assert.equal(change.after, after.files[webPath]);
  assert.match(change.after, /Temporary Orchard/);
  assert.equal(change.after.replace('Temporary Orchard', 'Orchard'), change.before);
  await page.getByRole('tab', { name: 'Diff', exact: true }).click();
  const diff = page.locator('.jini-revision-diff-card[aria-label="' + webPath + '"] .diff-files');
  await diff.locator(':scope > div').nth(1).getByText(/Temporary Orchard/).first().waitFor();
  const original = await diff.locator(':scope > div').first().innerText();
  assert.match(original, /Orchard/);
  assert.doesNotMatch(original, /Temporary Orchard/);
  const undo = await call('workspace.undo_turn', { id, turnId: edit.turnId });
  assert.deepEqual(undo.conflicts, []);
  const restored = await call('workspace.read_source', { id });
  assert.deepEqual(restored.files, before.files);
  assert.ok((await call('workspace.turns', { id })).find(row => row.turnId === edit.turnId)?.undone);
  return restored;
}

export async function testAppFixture({ profile, scratch, item }) {
  assert.equal(item.id, 'one-test-app');
  assert.equal(dirname(scratch), join(tmpdir()));
  assert.ok(basename(scratch).startsWith(evalProfilePrefix));
  assert.equal(profile, join(scratch, 'profile'));
  assert.equal(process.env.JENZI_SHELL_DATA_DIR, profile);
  // The React add-face SDK is distinct from the Expo web renderer. Require the latter before spending any turn.
  const template = fileURLToPath(new URL('../../examples/linked-task-list/', import.meta.url));
  assert.ok(await templateModulesReady(template), 'The linked starter modules for the Expo web capture are missing.');
  const owner = ownerActions();
  return {
    options: { ...owner.options, agyConfigHome: scratch },
    async exercise(context) {
      const { page, agents, call, url, result, seconds, trace } = context;
      assert.equal(profile, context.profile);
      assert.equal(scratch, context.scratch);
      assert.deepEqual(item, context.item);
      const selections = item.turns.map((turn, index) =>
        planSelections({ engine: rotation(index), agents, item: { turns: [turn] } })[0]);
      assert.deepEqual(await call('apps.list', {}), []);
      observePhoneSetup(context);
      await page.goto(url + '/agent-chat');
      let id, boardId, source, review;
      const read = () => call('workspace.read_source', { id });
      const open = () => call('design.board.open', { id, boardId });
      const workspace = tab => page.goto(url + '/workspace?app=' + id + '&tab=' + tab);
      for (const [index, turn] of item.turns.entries()) {
        const { step } = turn;
        const selection = selections[index];
        if (id) {
          await workspace('code');
          await page.getByRole('tabpanel', { name: 'Code', exact: true }).waitFor();
        }
        await pick(page, selection);
        if (step === 1) {
          const [app] = await call('apps.list', {});
          checkReview(review.key, { app, board: await open(), source: await read(), captures: review.captures });
        }
        const checks = [1, 2, 4, 6, 8].includes(step)
          ? ' Run workspace.check_code after saving and resolve any findings without unrelated edits.' : '';
        const say = 'Disposable Test App only. Use delegated Jenzi tools only. No shell commands, tests, secrets, publishing or external effects. ' + turn.say + checks;
        const reply = await sendTurn({ page, turn: { say }, selection, seconds, trace });
        assert.equal(reply.input.id, id);
        const write = step === 4 ? 'apps.add_face' : [3, 7].includes(step) ? 'design.preview.capture' : 'workspace.write_files';
        const names = step === 0 ? checkPlanningTools(delegatedTools(reply)) : requireScopedTurn(reply, false, { write });
        const apps = await call('apps.list', {});
        assert.equal(apps.length, 1);
        const [app] = apps;
        assert.equal(app.name, 'Test App');
        id ??= app.id;
        assert.equal(app.id, id);
        const before = source;
        source = await read();
        checkNoGeneratedTests(source.files);
        assert.ok(!names.includes('workspace.run_tests'));
        if (checks) {
          assert.ok(names.lastIndexOf('workspace.check_code') > names.lastIndexOf(write), 'Missing code check after the final save');
          const checked = await call('workspace.check_code', { id, revision: source.revision });
          assert.equal(checked.ok, true, checked.output);
          assert.equal(checked.revision, revision(source));
        }
        const receipt = [selection.engine, selection.model, selection.reasoning, revision(source)].filter(Boolean).join(' ');
        const record = proof => recordStep(result, step, id, receipt + ' · ' + proof);
        if (step === 0) {
          const boards = await call('design.board.list', { id });
          assert.equal(boards.length, 1);
          boardId = boards[0].id;
          const initial = await open();
          assert.equal(initial.title, 'Orchard plan');
          assert.deepEqual(initial.assets, []);
          const captures = await reviewScreens(page, url, id, initial);
          const board = await open();
          assert.deepEqual(mockups(board), mockups(initial));
          const key = acknowledgeMockups({ app, board, source: await read(), captures });
          review = { key, captures, screens: mockups(board) };
          record('test-only review ' + key + ' board ' + boardId + ' revision ' + board.revision + ' PNGs ' + captures.join(' '));
          await installCapture(page, url, id);
        } else if ([1, 2, 6].includes(step)) {
          assert.ok(names.includes('workspace.build'));
          if (step === 1) assert.ok(names.includes('design.board.open') &&
            names.indexOf('design.board.open') < names.indexOf('workspace.write_files'));
          assert.notEqual(revision(source), revision(before));
          assert.match(source.files[webPath], /Orchard/);
          assert.match(source.files['core/orchard.ts'], /Add apple/);
          assert.match(source.files[webPath], /\.\.\/\.\.\/core\/orchard/);
          if (step === 6) {
            assert.match(source.files['core/counter.ts'], /export\s+function\s+nextApple\b/);
            for (const path of [webPath, mobilePath]) {
              assert.match(source.files[path], /import\s*\{[^}]*\bnextApple\b[^}]*\}\s*from\s*['"]\.\.\/\.\.\/core\/counter(?:\.ts)?['"]/);
              assert.ok(source.files[path].match(/\bnextApple\b/g)?.length >= 2);
            }
          }
          await workspace('preview');
          await checkCounter(page, app, source, step !== 1);
          record(step === 1 ? 'Orchard 0 → 1' : (step === 6 ? 'shared counter imports, ' : '') + 'Orchard 0 → 1 → 0');
        } else if ([3, 7].includes(step)) {
          assert.equal(revision(source), revision(before));
          const board = await open();
          assert.deepEqual(mockups(board), review.screens);
          assert.equal(board.assets.length, step === 3 ? 1 : 2);
          const web = await checkStoredPicture(context, id, boardId, 'Orchard');
          if (step === 3) { review.web = web; record(web); }
          else {
            assert.equal(web, review.web);
            record(await checkStoredPicture(context, id, boardId, 'Harvest'));
          }
        } else if (step === 4) {
          assert.deepEqual(app.faces, { web: true, mobile: true });
          assert.equal(app.platform, 'react');
          for (const [path, text] of Object.entries(before.files)) {
            if (/^(?:web|core)\//.test(path)) assert.equal(source.files[path], text);
          }
          assert.match(source.files[mobilePath], /Harvest/);
          assert.match(source.files[mobilePath], /\.\.\/\.\.\/core\/orchard/);
          record('preserved web, added Harvest');
          await workspace('preview');
          const qr = await currentPhone(context, { ...source, id, faces: app.faces }, {});
          const ios = await checkBundle(qr, 'ios');
          const android = await checkBundle(qr, 'android');
          recordStep(result, 5, id, revision(source) + ' LAN QR · ' + ios + ' · ' + android);
        } else {
          assert.equal(step, 8);
          source = await undoEdit(context, id, before, source);
          record('Diff and undo restored ' + revision(source));
        }
      }
      for await (const [step, evidence] of owner.receipts(context, id, boardId, source)) {
        recordStep(result, step, id, evidence);
      }
      assert.equal(result.checked.length, 14);
    },
  };
}
