import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
const file = 'web/src/native.js';
const initial = 'export default "before";\n';
const patched = 'export default "native patch";\n';
const parse = raw => raw.split('\n\n').flatMap(block => {
  const kind = /^event: (.+)$/m.exec(block)?.[1];
  const data = /^data: (.+)$/m.exec(block)?.[1];
  return data ? [{ kind, data: JSON.parse(data) }] : [];
});
test('native edit receipts drive Undo without taking ownership of later saves', { timeout: 90_000 }, async t => {
  const { sessionHeaders, url, call, page, profile, turn } = await actionFixture(t, {
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, probeCodex: true,
  });
  const scratch = dirname(profile);
  const checkpoint = join(scratch, 'owner-saved');
  const codex = join(scratch, 'bin/codex');
  const codexSource = (await readFile(codex, 'utf8')).replace("import { appendFileSync, readFileSync }", "import { appendFileSync, readFileSync, writeFileSync }");
  const marker = 'const prompt = Buffer.concat(chunks).toString();';
  assert.ok(codexSource.includes(marker));
  // Retain the repository fixture's normal behavior outside this single scripted turn.
  await writeFile(codex, codexSource.replace(marker, marker + `
    if (prompt.includes('Native undo verification')) {
      const emit = e => console.log(JSON.stringify(e));
      const item = {id:'native-patch',type:'file_change',
        changes: prompt.includes('missing path') ? [] : [{path:${JSON.stringify(file)},kind:'update'}]};
      if (readFileSync(${JSON.stringify(file)}, 'utf8') !== ${JSON.stringify(initial)}) process.exit(7);
      emit({type:'thread.started',thread_id:randomUUID()});
      emit({type:'turn.started'});
      emit({type:'item.started',item:{...item,status:'in_progress'}});
      writeFileSync(${JSON.stringify(file)},${JSON.stringify(patched)});
      emit({type:'item.completed',item:{...item,status:'completed'}});
      if (prompt.includes('owner overlap')) {
        const expires = Date.now() + 10_000;
        for (;;) {
          try { readFileSync(${JSON.stringify(checkpoint)}); break; }
          catch (error) { if (error.code !== 'ENOENT' || Date.now() >= expires) throw error; }
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      emit({type:'item.completed',item:{id:'final',type:'agent_message',text:'Fixture completed the native edit.'}});
      emit({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}});
      process.exitCode = 0;
    } else`
  ).replace('const rosterTarget', '{\nconst rosterTarget') + '\n}\n');
  const agy = join(scratch, 'discovery-bin/agy');
  const agySource = await readFile(agy, 'utf8');
  await writeFile(agy, agySource + `
    else if (args[0] === 'models') console.log('[]');
    else if (args.includes('-p')) {
      if (!args.at(-1).includes('Native undo verification')) process.exit(8);
      const {readFileSync,writeFileSync}=await import('node:fs');
      const {randomUUID}=await import('node:crypto');
      const emit = e => console.log(JSON.stringify(e));
      const conversation_id = randomUUID();
      const path = ${JSON.stringify(file)}, before = ${JSON.stringify(initial)}, after = ${JSON.stringify(patched)};
      if (readFileSync(path,'utf8') !== before) process.exit(7);
      emit({event:'init',init:{model:'Fixture'}});
      const tool = {conversation_id,step_index:1,step_type:'tool'};
      const info = {name:'replace_file_content',parameters:{TargetFile:path,TargetContent:before,ReplacementContent:after}};
      emit({event:'step_update',step_update:{...tool,state:'ACTIVE',tool_info:info}});
      writeFileSync(path,after);
      emit({event:'step_update',step_update:{...tool,state:'DONE',tool_info:{...info,output:'File edited'}}});
      emit({event:'result',result:{status:'SUCCESS',response:'Fixture completed the native edit.'}});
    }
  `);
  const claude = join(scratch, 'bin/claude');
  const claudeSource = await readFile(claude, 'utf8');
  const answerMarker = 'const answer =';
  assert.ok(claudeSource.includes(answerMarker));
  await writeFile(claude, claudeSource.replace(answerMarker, `
    const edit = /Native undo verification.*Claude (Write|Edit|MultiEdit)/.exec(prompt)?.[1];
    if (edit) {
      const file = ${JSON.stringify(file)}, before = ${JSON.stringify(initial)}, after = ${JSON.stringify(patched)};
      if (readFileSync(file, 'utf8') !== before) process.exit(7);
      const input = { file_path: file, ...(edit === 'Write' ? { content: after } : edit === 'Edit'
        ? { old_string: before, new_string: after } : { edits: [{ old_string: before, new_string: after }] }) };
      const id = 'native-edit';
      emit({ type: 'assistant', session_id: session, message: { id: randomUUID(), role: 'assistant',
        model: 'claude-sonnet-fixture', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: edit, input }] } });
      writeFileSync(file, after);
      emit({ type: 'user', session_id: session, message: { role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: 'File edited', is_error: false }] } });
    }
    ` + answerMarker));
  async function reply(id, agentId, scenario = '', onReceipt) {
    const prompt = 'Native undo verification. Edit the existing source file with your native tool. ' + scenario;
    const response = await fetch(url + '/api/tools/call', { method: 'POST',
      headers: { ...sessionHeaders(), origin: url, 'content-type': 'application/json', accept: 'text/event-stream', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ tool:'agent.reply', input:{id, prompt, message:prompt,
        selection:{agentId, ...(agentId === 'codex' ? {model:'gpt-6.1-sol'} : agentId === 'claude' ? {model:'claude-sonnet-fixture'} : {})}, preferSubagents:false} }),
    });
    assert.equal(response.status, 200);
    if (!onReceipt) return parse(await response.text());
    const events = [], decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of response.body) {
      pending += decoder.decode(chunk, { stream: true });
      const blocks = pending.split('\n\n');
      pending = blocks.pop();
      for (const event of parse(blocks.join('\n\n'))) {
        events.push(event);
        if (event.kind === 'agent' && event.data.kind === 'tool_result') await onReceipt();
      }
    }
    return events;
  }
  for (const [engine, nativeTool] of [['codex', 'apply_patch'], ['antigravity', 'Edit'],
    ...['Write', 'Edit', 'MultiEdit'].map(tool => ['claude', tool])]) {
    await t.test(`${engine} ${nativeTool}`, async child => {
      const { id } = await call('apps.create', {name: engine + ' native Undo', platform:'react'});
      const read = () => call('workspace.read_source',{id});
      const history = () => call('workspace.turns',{id});
      await call('workspace.write_files',{id, revision:(await read()).revision, files:{'web/src/main.jsx':'export {};',[file]:initial}});
      const before = await read();
      assert.deepEqual(await history(), []);
      const events = await reply(id, engine, engine === 'claude' ? 'Claude ' + nativeTool : '');
      assert.equal(events.at(-1)?.kind, 'end', JSON.stringify(events));
      const uses = events.filter(e => e.kind === 'agent' && e.data.kind === 'tool_use').map(e => e.data);
      assert.ok(uses.some(e => e.name === nativeTool), JSON.stringify(events));
      const after = await read();
      assert.equal(after.files[file], patched);
      assert.ok(after.revision.generation > before.revision.generation, JSON.stringify(after.revision));
      const turns = await history();
      const entry = turns.find(x => x.changes.some(change => change.path === file));
      if (entry) {
        assert.equal(entry.untrackedNativeEdit, undefined);
        const undo = { toolId:'workspace.undo_turn', input:{turnId:entry.turnId} };
        if (engine === 'claude') {
          assert.equal(entry.changes.find(change => change.path === file).unverified, undefined);
          assert.deepEqual(toolOutput((await turn([undo],id)).results[0],undo.toolId).conflicts,[]);
        } else {
          const request = { id, ...undo.input };
          const review = await call(undo.toolId, request);
          assert.deepEqual(review.confirmationRequired, [file]);
          assert.equal((await read()).files[file], patched, 'A path-only receipt must wait for owner approval');
          const confirmed = await call(undo.toolId, { ...request, confirmationToken: review.confirmationToken });
          assert.deepEqual(confirmed.conflicts, []);
        }
      }
      const restored = await read();
      child.diagnostic(JSON.stringify({engine, nativeTool, uses, before:before.revision.generation, after:after.revision.generation,
        journal:turns, restored:restored.files[file], sourceFrame: events.find(e=>e.kind==='workspace')?.data?.changes}));
      assert.equal(restored.files[file], initial,
        engine + ' completed a native file edit but Undo did not restore it' + (!entry ? ' (no journal entry to Undo)' : ''));
    });
  }

  async function createApp(name) {
    const { id } = await call('apps.create', { name, platform: 'react' });
    const read = () => call('workspace.read_source', { id });
    await call('workspace.write_files', { id, revision: (await read()).revision, files: { 'web/src/main.jsx': 'export {};', [file]: initial } });
    return { id, read, history: () => call('workspace.turns', { id }) };
  }
  await t.test('antigravity is refused before its native edit while Shell is off', async () => {
    const { id, read, history } = await createApp('Refused native edit');
    const before = await read();
    await call('chat.behavior.set', { key: 'shell', value: false });
    const events = await reply(id, 'antigravity');
    assert.equal(events.at(-1)?.kind, 'error', JSON.stringify(events));
    assert.match(events.at(-1).data.message, /full CLI access.*turn on Shell\./);
    assert.ok(events.every(event => event.data.kind !== 'tool_use'));
    assert.deepEqual(await read(), before, 'The refused engine must never reach its native edit');
    assert.deepEqual(await history(), []);
    await call('chat.behavior.set', { key: 'shell', value: true });
  });
  await t.test('a save after the receipt stays foreign', async () => {
    const { id, read, history } = await createApp('Receipt followed by owner save');
    const owner = 'export default "owner saved";';
    const events = await reply(id, 'codex', 'owner overlap', async () => {
      await writeFile(join(profile, id, 'files', file), owner);
      await writeFile(checkpoint, '');
    });
    assert.equal(events.at(-1)?.kind, 'end', JSON.stringify(events));
    assert.equal((await read()).files[file], owner, 'The owner must save after the engine receipt');
    const [entry] = await history();
    assert.deepEqual(entry?.changes, [{ path: file, before: initial, after: patched, unverified: true, interleaved: true }],
      'The turn must preserve the receipt bytes, not the later owner save');
    assert.deepEqual((await call('workspace.undo_turn', { id, turnId: entry.turnId })).conflicts, [file]);
    assert.equal((await read()).files[file], owner);
  });

  await t.test('a successful receipt without a path is rebuilt from the real file changes and can be undone after confirmation', async () => {
    const { id, read, history } = await createApp('Untracked native edit');
    const events = await reply(id, 'codex', 'missing path');
    assert.equal(events.at(-1)?.kind, 'end', JSON.stringify(events));
    assert.equal((await read()).files[file], patched);
    const [entry] = await history();
    assert.equal(entry?.untrackedNativeEdit, undefined);
    assert.deepEqual(entry?.changes, [{ path: file, before: initial, after: patched, unverified: true }]);
    const tab = await page('/workspace?app=' + id + '&tab=diff');
    const summary = tab.getByRole('region', { name: 'Recent AI turns' });
    await summary.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    await summary.getByRole('button', { name: file, exact: true }).click();
    assert.ok((await tab.getByRole('tabpanel', { name: 'Diff' }).locator('pre').allTextContents()).includes(initial));
  });
});
