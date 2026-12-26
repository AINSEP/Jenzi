import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startSqliteTrace } from '../server/composition/sqlite-trace.ts';
import { test } from 'node:test';
import { createChatHistory, createTurnTrace } from '@jenzi/chat/server';
import { createChatRuns } from '../server/chat-runs.ts';
import { withoutReplySecrets } from '../server/composition/reply-secrets.ts';

async function chat(t) {
  const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-reply-secrets-'));
  const opened = [];
  const open = async cleanReply => {
    const history = await createChatHistory(dir, async () => undefined, {
      isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
      object: value => value, string: value => String(value ?? ''), cleanReply,
    });
    opened.push(history);
    return history;
  };
  const history = await open();
  t.after(() => { rmSync(dir, { recursive: true, force: true }); });
  const scope = 'app-a';
  const { id: thread } = await history.dispatch('chat.create', { appId: scope });
  const { row } = history.runs.claim({ owner: 'jenzi-operator', scope, thread, replyId: 'test-reply' }, 'test');
  const messages = from => from.dispatch('chat.messages', { appId: scope, id: thread });
  return { history, row, messages, open, dir };
}

test('a failed clean-up still ends the reply', async t => {
  const { history, row, messages } = await chat(t);
  t.after(() => history.close());
  const reported = [];
  const store = { ...history.runs, rewrite: () => { throw new Error('disk'); } };
  const runs = createChatRuns(store, new AbortController().signal, error => reported.push(error));
  await runs.launch(row, undefined, async () => ({ text: 'Done.' }), () => {});
  const [reply] = await messages(history);
  assert.equal(reply.runStatus, 'succeeded');
  assert.equal(reported.length, 1);
});

function frameStorage(dir, runId) {
  const db = new DatabaseSync(join(dir, 'chat-history.sqlite'), { readOnly: true });
  try {
    return db.prepare("SELECT seq, typeof(data) AS format, octet_length(data) AS bytes FROM jenzi_chat_run_frames WHERE runId = ? AND kind = 'agent' ORDER BY seq")
      .all(runId).map(row => ({ ...row }));
  } finally { db.close(); }
}

test('background compression preserves a large saved result and leaves short legacy rows readable', async t => {
  const { history, row, messages, open, dir } = await chat(t);
  const event = { kind: 'tool_result', toolUseId: 'read', content: 'tamaño 🐈\n'.repeat(50_000), isError: false };
  const legacy = { kind: 'text', text: 'An older plain row' };
  history.runs.checkpoint(row.runId, 'agent', legacy);
  history.runs.checkpoint(row.runId, 'agent', event);
  history.runs.checkpoint(row.runId, 'end', { status: 'succeeded' }, 'succeeded');
  history.close();

  const reopened = await open();
  t.after(() => reopened.close());
  assert.deepEqual(reopened.runs.events(row.runId), [legacy, event]);
  const before = frameStorage(dir, row.runId);
  await reopened.compressFinishedFrames(new AbortController().signal);
  const after = frameStorage(dir, row.runId);
  assert.deepEqual(after.map(frame => frame.format), ['text', 'blob']);
  assert.deepEqual(after.map(frame => frame.seq), before.map(frame => frame.seq));
  assert.ok(after[1].bytes < before[1].bytes / 10);
  assert.deepEqual(reopened.runs.frames(row.runId, 0).map(frame => frame.data), [legacy, event, { status: 'succeeded' }]);
  assert.deepEqual((await messages(reopened))[0].events, [legacy, event]);
  reopened.runs.rewrite(row.runId, events => events);
  assert.deepEqual(frameStorage(dir, row.runId), after);
});

test('a key repeated by the assistant is not kept in the saved reply', async t => {
  const { history, row, messages, dir } = await chat(t);
  t.after(() => history.close());
  // Joined here so that no scanner takes the made-up key for a real one.
  const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
  const after = ' Then open http://192.168.1.20:8081 and set password={password}.';
  const report = 'Result 🐈\n'.repeat(5000);
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, event) => {
    event({ kind: 'text', text: `Your key is ${key.slice(0, 11)}` });
    event({ kind: 'text', text: key.slice(11) });
    event({ kind: 'text', text: after });
    event({ kind: 'tool_use', id: 'read', name: 'read', input: { path: 'a.txt', edits: [`KEY ${key}`], limit: 5 } });
    event({ kind: 'tool_result', toolUseId: 'read', content: `KEY ${key} ${report}`, isError: false });
    return { text: '' };
  }, () => {});
  await history.compressFinishedFrames(new AbortController().signal);
  assert.equal(frameStorage(dir, row.runId).at(-1).format, 'blob');
  const [reply] = await messages(history);
  assert.equal(reply.content, `Your key is [REDACTED:credential]${after}`);
  assert.equal(JSON.stringify(history.runs.frames(row.runId, 0)).includes(key.slice(11)), false);
  assert.equal(reply.events.find(item => item.kind === 'tool_result').content, 'KEY [REDACTED:credential] ' + report);
  assert.deepEqual(reply.events.find(item => item.kind === 'tool_use').input,
    { path: 'a.txt', edits: ['KEY [REDACTED:credential]'], limit: 5 });
});

test('inline asset bytes are omitted from tool inputs before replay is saved', async t => {
  const { history, row, messages } = await chat(t);
  t.after(() => history.close());
  const inline = Buffer.from('Fixture image payload').toString('base64');
  const attachment = { attachment: 'reference.png' };
  const input = { assets: { 'assets/inline.png': inline, 'assets/reference.png': attachment } };
  const gateway = { toolId: 'workspace.write_files', input };
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, event) => {
    event({ kind: 'tool_use', id: 'direct', name: 'workspace.write_files', input });
    event({ kind: 'tool_use', id: 'provider', name: 'tool_workspace_write_files_4189b9e7', input });
    event({ kind: 'tool_use', id: 'gateway', name: 'mcp__bridge__execute_delegated_tool', input: gateway,
      bridgeCall: { name: 'workspace.write_files', input } });
    event({ kind: 'tool_use', id: 'adapter', name: 'call_mcp_tool',
      input: { ServerName: 'bridge', ToolName: 'execute_delegated_tool', Arguments: gateway } });
    event({ kind: 'tool_use', id: 'unrelated', name: 'other.tool', input: { text: inline } });
    const live = history.runs.events(row.runId);
    assert.equal(JSON.stringify(live.slice(0, 4)).includes(inline), false);
    assert.deepEqual(input.assets, { 'assets/inline.png': inline, 'assets/reference.png': attachment });
    return { text: 'Saved the file.' };
  }, () => {});

  const projected = { assets: { 'assets/inline.png': '[inline asset omitted]', 'assets/reference.png': attachment } };
  const gatewayProjection = { toolId: 'workspace.write_files', input: projected };
  const [reply] = await messages(history);
  assert.deepEqual(reply.events.filter(event => event.kind === 'tool_use').map(event => event.input), [
    projected, projected, gatewayProjection,
    { ServerName: 'bridge', ToolName: 'execute_delegated_tool', Arguments: gatewayProjection }, { text: inline },
  ]);
  assert.deepEqual(reply.events.find(event => event.id === 'gateway').bridgeCall.input, projected);
});

test('replay omits inline bytes across accepted file-write argument envelopes', async t => {
  const { history, row, messages } = await chat(t);
  t.after(() => history.close());
  const bytes = Buffer.from('Fixture payload').toString('base64');
  const fields = { assets: { 'assets/tiny.png': bytes } };
  const toolId = 'workspace.write_files';
  const name = 'execute_delegated_tool';
  const inputs = [
    { toolId, args: fields },
    { toolId, ...fields },
    { toolId, input: JSON.stringify(fields) },
    { arguments: JSON.stringify({ toolId, input: fields }) },
    { toolId, input: { input: fields } },
  ];
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, event) => {
    inputs.forEach((input, i) => event({ kind: 'tool_use', id: String(i), name, input }));
    return { text: 'Saved.' };
  }, () => {});
  const [reply] = await messages(history);
  const saved = reply.events.filter(event => event.kind === 'tool_use').map(event => event.input);
  assert.deepEqual(saved, JSON.parse(JSON.stringify(inputs).replaceAll(bytes, '[inline asset omitted]')));
});

for (const outcome of ['succeeded', 'failed', 'canceled']) {
  test(`live text is cleaned and its tail is saved when a reply ends as ${outcome}`, async t => {
    const { history, row, messages } = await chat(t);
    t.after(() => history.close());
    const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
    const runs = createChatRuns(history.runs, new AbortController().signal, () => {});
    let publish;
    const published = new Promise(resolve => { publish = resolve; });
    const liveText = () => history.runs.frames(row.runId, 0)
      .filter(frame => frame.kind === 'agent' && frame.data.kind === 'text')
      .map(frame => frame.data.text).join('');

    const done = runs.launch(row, undefined, async (signal, event) => {
      event({ kind: 'text', text: 'Here 🐈'.slice(0, -1) });
      event({ kind: 'text', text: '🐈'.slice(1) + ` is ${key.slice(0, 11)}` });
      event({ kind: 'status', status: 'working' });
      event({ kind: 'text', text: key.slice(11) + ' followed by gh' });
      publish(liveText());
      if (outcome === 'canceled') {
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      }
      return { text: '', error: outcome === 'succeeded' ? undefined : 'Interrupted' };
    }, () => {});
    const streamed = await published;
    if (outcome === 'canceled') await runs.stop(row);
    await done;

    assert.ok(streamed.startsWith('Here 🐈 is [REDACTED:credential]'));
    assert.equal(streamed.includes(key.slice(11)), false);
    const [reply] = await messages(history);
    assert.equal(reply.runStatus, outcome);
    assert.equal(reply.content, 'Here 🐈 is [REDACTED:credential] followed by gh');
  });
}

test('text held back for cleaning is saved before the tool step that followed it', async t => {
  const { history, row } = await chat(t);
  t.after(() => history.close());
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, event) => {
    event({ kind: 'text', text: 'Checking gh' });
    event({ kind: 'tool_use', id: 'read', name: 'read', input: {} });
    event({ kind: 'text', text: 'Done.' });
    return { text: '' };
  }, () => {});
  const saved = history.runs.frames(row.runId, 0).filter(frame => frame.kind === 'agent').map(({ data }) => data);
  const tool = saved.findIndex(event => event.kind === 'tool_use');
  const text = events => events.map(event => event.text ?? '').join('');
  assert.equal(text(saved.slice(0, tool)), 'Checking gh');
  assert.equal(text(saved.slice(tool + 1)), 'Done.');
});

test('a key split across thinking pieces is never sent, and thinking stays apart from the reply', async t => {
  const { history, row } = await chat(t);
  t.after(() => history.close());
  const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  let live;
  await runs.launch(row, undefined, async (_signal, event) => {
    event({ kind: 'thinking', text: `Use ${key.slice(0, 11)}` });
    event({ kind: 'thinking', text: `${key.slice(11)} here` });
    event({ kind: 'text', text: 'Done.' });
    await new Promise(resolve => setImmediate(resolve));
    live = history.runs.frames(row.runId, 0).filter(frame => frame.kind === 'agent').map(({ data }) => data);
    return { text: '' };
  }, () => {});
  const text = kind => live.filter(event => event.kind === kind).map(event => event.text).join('');
  assert.equal(text('thinking'), 'Use [REDACTED:credential] here');
  assert.equal(JSON.stringify(live).includes(key.slice(11)), false);
  const saved = history.runs.frames(row.runId, 0).filter(frame => frame.kind === 'agent').map(({ data }) => data);
  assert.equal(saved.filter(event => event.kind === 'text').map(event => event.text).join(''), 'Done.');
});

test('a mentioned key header keeps the text after it; key blocks are still removed', () => {
  const clean = text => withoutReplySecrets([{ kind: 'text', text }])[0].text;
  const line = kind => ['-----', kind, ' PRIVATE', ' KEY-----'].join('');
  const body = 'MIIEvQIBADAN'.repeat(4);
  const mention = `A PEM file starts with ${line('BEGIN')} and then base64. Keep this.`;
  assert.equal(clean(mention), mention);
  assert.equal(clean(`${line('BEGIN')}\n${body}\n${line('END')}\nafter`), '[REDACTED:private_key]\nafter');
  assert.equal(clean(`cut off: ${line('BEGIN')}\n${body}`), 'cut off: [REDACTED:private_key]');
  assert.equal(clean(`     1\t${line('BEGIN')}\n     2\t${body}`), '     1\t[REDACTED:private_key]');
  assert.equal(clean(`     1  ${line('BEGIN')}\n     2  ${body}\n     3  ${body}`), '     1  [REDACTED:private_key]');
  assert.equal(clean(`${mention}\n${line('BEGIN')}\n${body}\n${line('END')}`), `${mention}\n[REDACTED:private_key]`);
});

test('a reply cut off by a crash is cleaned at the next start, and a failed clean-up still opens', async t => {
  const { history, row, messages, open } = await chat(t);
  const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
  history.runs.checkpoint(row.runId, 'status', { status: 'running' }, 'running');
  history.runs.checkpoint(row.runId, 'agent', { kind: 'text', text: key.slice(0, 11) });
  history.runs.checkpoint(row.runId, 'agent', { kind: 'text', text: key.slice(11) });
  history.close();
  const reopened = await open(withoutReplySecrets);
  assert.equal((await messages(reopened))[0].content, '[REDACTED:credential]');
  const second = reopened.runs.claim({ owner: 'jenzi-operator', scope: 'app-a', thread: row.thread, replyId: 'second' }, 'test');
  reopened.runs.checkpoint(second.row.runId, 'agent', { kind: 'text', text: 'Half a reply' });
  reopened.close();
  const after = await open(() => { throw new Error('broken'); });
  t.after(() => after.close());
  assert.equal((await messages(after))[1].runStatus, 'failed');
});

test('a header before a very long line of key fields is cleaned quickly', () => {
  const text = `${['-----BEGIN', ' PRIVATE', ' KEY-----'].join('')}\n${'Comment: '.repeat(20_000)}`;
  const started = Date.now();
  assert.equal(withoutReplySecrets([{ kind: 'text', text }])[0].text, '[REDACTED:private_key]');
  assert.ok(Date.now() - started < 10_000);
});

test('an imported chat holding a key is imported without the key in its title or message', async t => {
  const { history } = await chat(t);
  t.after(() => history.close());
  const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
  await history.dispatch('chat.import', { appId: 'app-a', id: 'legacy-chat',
    messages: [{ id: 'old-user', role: 'user', content: `${key} is for the build` }] });
  const conversations = await history.dispatch('chat.list', { appId: 'app-a' });
  const saved = await history.dispatch('chat.messages', { appId: 'app-a', id: 'legacy-chat' });
  assert.equal(JSON.stringify([conversations, saved]).includes(key.slice(0, 20)), false);
  assert.equal(saved[0].content, '[token removed] is for the build');
});

test('tool calls keep image bytes out of saved chat events and full traces', async t => {
  const { history, row, dir } = await chat(t);
  t.after(() => history.close());
  const image = Buffer.from('fixture uploaded image'.repeat(16)).toString('base64');
  const uri = 'data:image/png;base64,' + image;
  const input = { toolId: 'workspace.write_files', input: {
    assets: { 'assets/fixture.png': image, 'assets/from-file.jpg': { attachment: 'file.jpg' } },
    files: [{ path: 'src/App.jsx', content: 'export const preview = "' + uri + '";' }],
  } };
  const tool = { kind: 'tool_use', id: 'save', name: 'execute_delegated_tool', input };
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, record) => {
    record(tool);
    return { text: 'Saved.' };
  }, () => {});

  const db = new DatabaseSync(join(dir, 'chat-history.sqlite'), { readOnly: true });
  try {
    const events = db.prepare("SELECT data FROM jenzi_chat_run_frames WHERE runId = ? AND kind = 'agent'").all(row.runId);
    assert.ok(events.some(({ data }) => typeof data === 'string' && data.includes('assets/fixture.png')));
    assert.ok(events.every(({ data }) => typeof data === 'string' && !data.includes(image)), 'SQLite must never receive base64 tool inputs');
  } finally { db.close(); }

  const path = join(dir, 'trace.sqlite');
  const sink = await startSqliteTrace(path, join(dir, 'profile'), error => { throw error; });
  t.after(() => sink.dispose());
  const trace = createTurnTrace({ ...sink.ai, sink: { ...sink.ai.sink, capture: 'full' }, observability: sink.port },
    new AbortController().signal);
  await trace.run(async () => {
    trace.start('fixture', 'scripted', 'Save the fixture image.');
    trace.observe({ ...tool, type: 'tool_use' });
    trace.observe({ type: 'tool_result', toolUseId: 'save', content: 'Saved.' });
  });
  await sink.dispose();
  const traceDb = new DatabaseSync(path, { readOnly: true });
  try {
    const { input_text } = traceDb.prepare("SELECT input_text FROM tool_calls WHERE name = ?").get(tool.name);
    if (!process.env.GITHUB_ACTIONS) assert.match(input_text, /assets\/fixture.png/);
    assert.ok(!input_text?.includes(image), 'Full SQLite traces must exclude base64 tool inputs');
  } finally { traceDb.close(); }
  assert.equal(input.input.assets['assets/fixture.png'], image, 'Execution keeps the original tool arguments');
});
