import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';
import { agent, file, initial, installNativeEdges, owner } from './fixtures/native-undo-edges.mjs';

async function lane(t) {
  const fx = await actionFixture(t, { sandbox: true, probeCodex: true });
  await installNativeEdges(fx);
  const { url, call, profile } = fx;

  async function create(engine, scenario, toolName, onToolUse, { refused = false } = {}) {
    const { id } = await call('apps.create', { name: engine + ' ' + scenario, platform: 'react' });
    const read = () => call('workspace.read_source', { id });
    const history = () => call('workspace.turns', { id });
    await call('workspace.write_files', { id, revision: (await read()).revision, files: {
      'web/src/main.jsx': 'export {};', [file]: initial, ...(scenario === 'shell-overlap' ? { 'web/src/owner.js': initial } : {}),
    } });
    const raw = (tool, input, accept = 'application/json') => fetch(url + '/api/tools/call', {
      method: 'POST', headers: { ...fx.sessionHeaders(), origin: url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', accept },
      body: JSON.stringify({ tool, input: { id, ...input } }),
    });
    const prompt = 'Native edge ' + scenario;
    const before = refused ? await read() : undefined;
    const model = { claude: 'claude-sonnet-fixture', codex: 'gpt-6.1-sol' }[engine];
    const response = await raw('agent.reply', { prompt, message: prompt,
      selection: { agentId: engine, ...(model && { model }) }, preferSubagents: false }, 'text/event-stream');
    const saved = join(profile, id, 'files', file);
    let stream = '';
    if (onToolUse) {
      const decoder = new TextDecoder();
      let observed = false;
      for await (const chunk of response.body) {
        stream += decoder.decode(chunk, { stream: true });
        if (!observed && stream.includes('"name":"' + toolName + '"')) {
          observed = true;
          await onToolUse({ id, read, saved });
        }
      }
      stream += decoder.decode();
    } else stream = await response.text();
    assert.equal(response.status, 200, stream);
    if (refused) {
      // A full-CLI-only adapter must stop before either a path receipt or Bash can touch this workspace.
      const events = parseEvents(stream);
      assert.equal(events.at(-1)?.kind, 'error', stream);
      assert.match(events.at(-1).data.message, /full CLI access.*turn on Shell\./);
      assert.ok(events.every(event => event.data.kind !== 'tool_use' && event.kind !== 'end'), stream);
      assert.equal(await readFile(saved, 'utf8'), initial);
      assert.deepEqual(await read(), before);
      assert.deepEqual(await history(), []);
      return;
    }
    assert.match(stream, /^event: end$/m);
    assert.doesNotMatch(stream, /^event: error$/m);
    assert.ok(stream.includes('"name":"' + toolName + '"'), stream);
    return { id, read, history, saved, route: '/workspace?app=' + id, raw };
  }
  return { ...fx, create };
}

function toolResponse(tab, name) {
  return tab.waitForResponse(response => response.url().endsWith('/api/tools/call') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.tool === name);
}

async function assertChatAnswerCannotBeReplayed(app, response) {
  assert.equal(response.status(), 200);
  const { input } = response.request().postDataJSON();
  const before = await app.read(), history = await app.history();
  const duplicate = await app.raw('workspace.confirmation_answer', { ...input, decision: 'approve' });
  assert.equal(duplicate.status, 400);
  assert.match((await duplicate.json()).error, /not active|already answered/i);
  assert.deepEqual(await app.read(), before);
  assert.deepEqual(await app.history(), history);
}

test('Undo never clobbers a save before a path-only receipt', { timeout: 150_000 }, async t => {
  const { create, page, send } = await lane(t);
  for (const [engine, toolName] of [['codex', 'apply_patch'], ['antigravity', 'Edit'], ['claude', 'Write']]) {
    await t.test(engine, async () => {
      const app = await create(engine, 'owner-before', toolName);
      assert.equal(await readFile(app.saved, 'utf8'), owner);
      const [entry] = await app.history();
      assert.ok(entry);
      const undoInput = { turnId: entry.turnId };
      const unsafe = await app.raw('workspace.undo_turn', undoInput);
      const body = await unsafe.json();
      assert.equal(await readFile(app.saved, 'utf8'), owner,
        'Undo clobbered the owner save made before the path-only success receipt');
      if (engine === 'claude') {
        // The declared bytes disagree with disk, so the turn is rebuilt from the real file changes:
        // restorable, but only after confirmation or as a conflict, never a silent clobber.
        assert.equal(entry.untrackedNativeEdit, undefined, 'Claude Write mismatch must still land as a history entry');
        assert.ok(entry.changes.some(change => change.path === file), 'the file change must be recorded');
        assert.equal(unsafe.status, 200);
        assert.ok(body.confirmationRequired?.includes(file) || body.conflicts?.includes(file), JSON.stringify(body));
        return;
      }
      assert.equal(unsafe.status, 200);
      assert.deepEqual(body.confirmationRequired, [file]);
      assert.deepEqual(entry.changes.map(({ path, unverified }) => [path, unverified]), [[file, true]]);
      const before = await app.read();
      const tab = await page(app.route + '&tab=diff');
      const history = tab.getByRole('region', { name: 'Recent AI turns' });
      const undo = history.getByRole('button', { name: 'Undo', exact: true });
      await undo.click({ timeout: 15_000 });
      const card = tab.getByRole('dialog', { name: 'Undo unverified changes?' });
      await card.getByText(file, { exact: true }).waitFor({ timeout: 15_000 });
      assert.deepEqual(await app.read(), before);
      await card.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.deepEqual(await app.read(), before);
      assert.equal((await app.history())[0].undone, undefined);

      // The chat gateway must offer the same decision, not silently run the inverse.
      const step = { toolId: 'workspace.undo_turn', input: undoInput };
      const review = send(tab, [step], 'Undo the latest AI turn');
      const chat = approvalCard(tab);
      await Promise.race([chat.getByText(file, { exact: true }).waitFor({ timeout: 20_000 }),
        review.then(() => assert.fail('Chat Undo finished without a confirmation card'))]);
      assert.deepEqual(await app.read(), before);
      const denied = toolResponse(tab, 'workspace.confirmation_answer');
      await answerApproval(tab, 'Deny');
      assert.ok((await review).results[0].isError);
      assert.deepEqual(await app.read(), before);
      await assertChatAnswerCannotBeReplayed(app, await denied);

      if (engine === 'codex') {
        const approve = send(tab, [step], 'Undo after reviewing the files');
        await chat.getByText(file, { exact: true }).waitFor({ timeout: 20_000 });
        const approved = toolResponse(tab, 'workspace.confirmation_answer');
        await answerApproval(tab, 'Allow once');
        assert.deepEqual(toolOutput((await approve).results[0], step.toolId).conflicts, []);
        await assertChatAnswerCannotBeReplayed(app, await approved);
      } else {
        await undo.click();
        await card.getByRole('button', { name: 'Undo these changes', exact: true }).click();
        await history.getByText('Undone', { exact: true }).waitFor({ timeout: 15_000 });
      }
      assert.equal((await app.read()).files[file], initial);
    });
  }
});

test('cancelled Diff offer is no longer actionable', { timeout: 120_000 }, async t => {
  const { create, page } = await lane(t);
  const app = await create('codex', 'shell-edit', 'Bash');
  const [{ turnId }] = await app.history();
  const tab = await page(app.route + '&tab=diff');
  const offered = toolResponse(tab, 'workspace.undo_turn');
  await tab.getByRole('region', { name: 'Recent AI turns' })
    .getByRole('button', { name: 'Undo', exact: true }).click();
  const card = tab.getByRole('dialog', { name: 'Undo unverified changes?' });
  await card.getByText(file, { exact: true }).waitFor({ timeout: 15_000 });
  const { confirmationToken } = await (await offered).json();
  assert.ok(confirmationToken);
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();
  await card.waitFor({ state: 'hidden' });
  assert.equal(await readFile(app.saved, 'utf8'), agent);
  assert.equal((await app.history())[0].undone, undefined);

  const reply = await app.raw('workspace.undo_turn', { turnId, confirmationToken });
  const body = await reply.json();
  const content = await readFile(app.saved, 'utf8');
  const undone = (await app.history())[0].undone ?? false;
  t.diagnostic(JSON.stringify({ status: reply.status, conflicts: body.conflicts, content, undone }));
  assert.deepEqual([reply.status, content, undone], [400, agent, false],
    'A dismissed Diff offer must not accept a late answer');
  assert.match(body.error, /no longer active|cancelled/i);
});

test('another Diff window can reopen an undo review after the original closes', { timeout: 120_000 }, async t => {
  const { create, page, sibling } = await lane(t);
  const app = await create('codex', 'shell-edit', 'Bash');
  const route = app.route + '&tab=diff';
  const turns = tab => tab.getByRole('region', { name: 'Recent AI turns' });
  const review = async tab => {
    await turns(tab).getByRole('button', { name: 'Undo', exact: true }).click();
    const card = tab.getByRole('dialog', { name: 'Undo unverified changes?' });
    await card.getByText(file, { exact: true }).waitFor({ timeout: 15_000 });
    return card;
  };
  const first = await page(route);
  const second = await sibling(first, route);
  await review(first);
  await first.close();
  assert.equal((await app.read()).files[file], agent);
  assert.equal((await app.history())[0].undone, undefined);

  const card = await review(second);
  await card.getByRole('button', { name: 'Undo these changes', exact: true }).click();
  await turns(second).getByText('Undone', { exact: true }).waitFor({ timeout: 15_000 });
  assert.equal((await app.read()).files[file], initial);
});

test('Diff answers are single-use even when undo finds a conflict', { timeout: 120_000 }, async t => {
  const { create } = await lane(t);
  async function offer() {
    const app = await create('codex', 'shell-edit', 'Bash');
    const [{ turnId }] = await app.history();
    const response = await app.raw('workspace.undo_turn', { turnId });
    assert.equal(response.status, 200);
    const { confirmationToken, confirmationRequired } = await response.json();
    assert.deepEqual(confirmationRequired, [file]);
    assert.ok(confirmationToken);
    return { app, answer: () => app.raw('workspace.undo_turn', { turnId, confirmationToken }) };
  }

  await t.test('expiry is checked before conflicts', async t => {
    const { app, answer } = await offer();
    await writeFile(app.saved, owner);
    const later = Date.now() + 301_000;
    const clock = t.mock.method(Date, 'now', () => later);
    let reply;
    try { reply = await answer(); }
    finally { clock.mock.restore(); }
    assert.equal(reply.status, 400, 'An expired Diff offer must be rejected even when a file conflicts');
    assert.match((await reply.json()).error, /expired/i);
    assert.equal(await readFile(app.saved, 'utf8'), owner);
    assert.equal((await app.history())[0].undone, undefined);
  });

  await t.test('a conflicted answer consumes the offer', async () => {
    const { app, answer } = await offer();
    await writeFile(app.saved, owner);
    const first = await answer();
    assert.equal(first.status, 200);
    assert.deepEqual((await first.json()).conflicts, [file]);
    assert.equal(await readFile(app.saved, 'utf8'), owner);
    await writeFile(app.saved, agent);
    const duplicate = await answer();
    const body = await duplicate.json();
    assert.deepEqual([duplicate.status, await readFile(app.saved, 'utf8'), (await app.history())[0].undone ?? false],
      [400, agent, false], 'A Diff offer must not accept another answer after a conflict');
    assert.match(body.error, /already answered/i);
  });
});

test('native Bash source changes stay in Recent AI turns as unverified', { timeout: 120_000 }, async t => {
  const { create, page, call, profile } = await lane(t);
  for (const engine of ['codex', 'antigravity', 'claude']) {
    await t.test(engine, async () => {
      const deletion = await create(engine, 'shell-delete', 'Bash');
      await assert.rejects(stat(deletion.saved), { code: 'ENOENT' });
      const [entry] = await deletion.history();
      assert.ok(entry, 'Native Bash deletion changed source but no journal entry or cannot-undo marker was recorded');
      assert.deepEqual(entry.changes, [{ path: file, before: initial, after: null, unverified: true }]);
      const blocked = await deletion.raw('workspace.undo_turn', { turnId: entry.turnId });
      assert.deepEqual((await blocked.json()).confirmationRequired, [file]);
      await assert.rejects(stat(deletion.saved), { code: 'ENOENT' });
      const tab = await page(deletion.route + '&tab=diff');
      const recent = tab.getByRole('region', { name: 'Recent AI turns' });
      await recent.getByRole('button', { name: 'Undo', exact: true }).click({ timeout: 15_000 });
      await tab.getByRole('dialog', { name: 'Undo unverified changes?' })
        .getByRole('button', { name: 'Undo these changes', exact: true }).click();
      await recent.getByText('Undone', { exact: true }).waitFor({ timeout: 15_000 });
      assert.equal((await deletion.read()).files[file], initial);
      if (engine !== 'codex') return;
      for (const scenario of ['shell-edit', 'shell-failed']) {
        const edit = await create(engine, scenario, 'Bash');
        const [{ turnId, changes }] = await edit.history();
        assert.deepEqual(changes, [{ path: file, before: initial, after: agent, unverified: true }]);
        await writeFile(edit.saved, owner);
        const conflict = await edit.raw('workspace.undo_turn', { turnId });
        assert.deepEqual((await conflict.json()).conflicts, [file]);
        assert.equal(await readFile(edit.saved, 'utf8'), owner);
      }
      const read = await create(engine, 'shell-read', 'Bash');
      assert.deepEqual(await read.history(), []);
      const ownerPath = 'web/src/owner.js';
      const overlap = await create(engine, 'shell-overlap', 'Bash', async ({ id, read, saved }) => {
        for (const until = Date.now() + 5_000;;) {
          try { await stat(saved); }
          catch (error) { if (error.code !== 'ENOENT') throw error; break; }
          assert.ok(Date.now() < until, 'The command did not delete its file');
          await delay(25);
        }
        await call('workspace.save_file', { id, path: ownerPath, content: owner, revision: (await read()).revision });
        await writeFile(join(dirname(profile), 'owner-saved'), '');
      });
      assert.equal((await overlap.read()).files[ownerPath], owner);
      const [overlapped] = await overlap.history();
      assert.ok(overlapped, 'An unrelated Jenzi save hid the Bash deletion before its completion receipt');
      assert.deepEqual(overlapped.changes, [{ path: file, before: initial, after: null, unverified: true }]);
    });
  }
  await t.test('antigravity is refused while Shell is off', async () => {
    await call('chat.behavior.set', { key: 'shell', value: false });
    await create('antigravity', 'shell-delete', 'Bash', undefined, { refused: true });
  });
});
