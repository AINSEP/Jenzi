import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { actionFixture } from './action-fixture.mjs';

// Build a real RGB PNG without reading any screen. Size the ancillary comment so the
// base64 field alone reproduces the 662 kB Drive 3 result, above the shell's JSON cap.
function fixturePng() {
  function uint(value) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
  }
  function chunk(type, bytes) {
    const body = Buffer.concat([Buffer.from(type), bytes]);
    return Buffer.concat([uint(bytes.length), body, uint(crc32(body))]);
  }
  const width = 510, height = 324;
  const header = chunk('IHDR', Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])]));
  const rows = Array.from({ length: height }, () => Buffer.concat([Buffer.of(0), randomBytes(3 * width)]));
  const pixels = chunk('IDAT', deflateSync(Buffer.concat(rows)));
  const end = chunk('IEND', Buffer.alloc(0));
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  const comment = Buffer.alloc(496_500 - signature.length - header.length - pixels.length - end.length - 12, 65);
  comment.write('Comment\0');
  const image = Buffer.concat([signature, header, chunk('tEXt', comment), pixels, end]);
  assert.equal(image.toString('base64').length, 662_000);
  return image;
}

async function emitImageResult(scratch) {
  const path = join(scratch, 'bin', 'claude');
  const source = await readFile(path, 'utf8');
  const marker = "if (prompt.includes('Fixture fail after tools.'))";
  assert.equal(source.split(marker).length, 2);
  const image = fixturePng();
  await writeFile(join(scratch, 'fixture.png'), image);
  await writeFile(path, source.replace(marker, `
    const data = readFileSync(join(dirname(launchLog), 'fixture.png'), 'base64');
    const use = randomUUID();
    record({ imageCharacters: data.length });
    emit({ type: 'assistant', session_id: session, message: {
      id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: use, name: 'Read', input: { file_path: 'fixture.png' } }],
    } });
    emit({ type: 'user', session_id: session, message: { role: 'user', content: [{
      type: 'tool_result', tool_use_id: use, is_error: false, content: [
        { type: 'text', text: 'Fixture image received' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
      ],
    }] } });
    ${marker}`));
  return image.toString('base64').slice(1024, 1120);
}

test('a 662 kB native image result preserves the user message, tool record and reply without saving image bytes',
  { timeout: 90_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const fragment = await emitImageResult(fx.scratch);
    const { id } = await fx.call('apps.create', { name: 'Large result', platform: 'react' });
    const tab = await fx.page('/workspace?app=' + id + '&tab=code');
    const responses = [];
    tab.on('response', response => {
      const request = response.request();
      if (request.method() !== 'POST' || request.url() !== fx.url + '/api/tools/call') return;
      const body = request.postDataJSON();
      if (body.tool === 'chat.save' || body.tool === 'agent.reply.start') {
        responses.push({ status: response.status(), tool: body.tool, input: body.input, bytes: request.postDataBuffer().length });
      }
    });
    const question = 'Describe the fixture image and preserve my original message.';
    const { events } = await fx.send(tab, [], question);
    assert.ok((await fx.log()).some(row => row.imageCharacters === 662_000));
    const { threadId, replyId } = responses.find(row => row.tool === 'agent.reply.start').input;
    const rows = await fx.call('chat.messages', { appId: id, id: threadId });
    const user = rows.find(row => row.role === 'user');
    const answer = rows.find(row => row.id === replyId);
    assert.ok(user.content.startsWith(question));
    assert.equal(answer.runStatus, 'succeeded');
    assert.equal(answer.content, 'Fixture engine replied.');
    assert.ok(JSON.stringify(events).includes('Fixture image received'), 'The tool text disappeared with the image');
    assert.ok(JSON.stringify(answer.events).includes('Fixture image received'));
    const db = new DatabaseSync(join(fx.profile, 'chat-history.sqlite'), { readOnly: true });
    try {
      const saved = db.prepare('SELECT content, run_status, run_id FROM ai_chat_messages WHERE conversation_id = ? AND role = ?')
        .get(threadId, 'assistant');
      assert.equal(saved.content, answer.content);
      assert.equal(saved.run_status, 'succeeded');
      const frames = db.prepare('SELECT data FROM jenzi_chat_run_frames WHERE runId = ?').all(saved.run_id);
      assert.ok(!JSON.stringify(frames).includes(fragment), 'Raw image persisted in the run journal');
    } finally { db.close(); }
    assert.ok(!JSON.stringify([events, responses, rows]).includes(fragment), 'Raw image crossed the client history boundary');
    for (const response of responses) {
      assert.ok(response.status < 300, response.tool + ' returned ' + response.status);
      assert.ok(response.bytes <= 512_000, response.tool + ' exceeded the shell JSON limit');
    }
    await tab.reload();
    await tab.getByText('Fixture engine replied.', { exact: true }).first().waitFor({ timeout: 15_000 });
    const restored = await fx.call('chat.messages', { appId: id, id: threadId });
    assert.equal(restored.find(row => row.id === user.id)?.content, user.content);
    assert.equal(restored.find(row => row.id === replyId)?.content, answer.content);
  });
