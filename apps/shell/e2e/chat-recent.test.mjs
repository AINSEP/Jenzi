import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';

function history(dir, observability) {
  return createChatHistory(dir, async () => ({}), {
    observability,
    isAppId: value => /^[a-z0-9-]{1,64}$/.test(value),
    invalidInput: message => new Error(message),
    object: value => value,
    string: value => String(value),
  });
}

test('chat.recent lists chats from the Dashboard and every app, with the app each belongs to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jenzi-recent-'));
  try {
    const chats = await history(dir);
    const dash = await chats.dispatch('chat.create', {});
    const first = await chats.dispatch('chat.create', { appId: 'app-one' });
    const second = await chats.dispatch('chat.create', { appId: 'app-two' });
    for (let i = 0; i < 6; i++) {
      await chats.dispatch('chat.save', { appId: 'app-one', id: first.id,
        message: { id: 'message-' + i, role: i % 2 ? 'assistant' : 'user', content: 'Message ' + i, createdAt: i + 1 } });
    }
    const recent = await chats.dispatch('chat.recent', {});
    assert.equal(recent.find(chat => chat.id === first.id).messageCount, 6);
    assert.equal(recent.find(chat => chat.id === second.id).messageCount, 0);
    assert.equal(recent.length, 3);
    const byId = new Map(recent.map(chat => [chat.id, chat.appId]));
    assert.equal(byId.get(dash.id), null);
    assert.equal(byId.get(first.id), 'app-one');
    assert.equal(byId.get(second.id), 'app-two');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('chat.recent flags a chat with a running reply and honours the limit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jenzi-recent-'));
  try {
    const chats = await history(dir);
    for (let i = 0; i < 5; i++) await chats.dispatch('chat.create', { appId: 'app-one' });
    assert.equal((await chats.dispatch('chat.recent', { limit: 2 })).length, 2);
    assert.ok((await chats.dispatch('chat.recent', {})).every(chat => chat.running === false));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const pause = () => new Promise(resolve => setTimeout(resolve, 5));

test('chat.recent keeps a queued or running chat in the list even when newer chats fill the limit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jenzi-recent-'));
  try {
    const chats = await history(dir);
    const busy = await chats.dispatch('chat.create', { appId: 'app-one' });
    await pause();
    chats.runs.claim({ owner: 'jenzi-operator', scope: 'app-one', thread: busy.id, replyId: 'reply-1' }, 'fingerprint-1');
    const idle = [];
    for (let i = 0; i < 3; i++) { await pause(); idle.push(await chats.dispatch('chat.create', { appId: 'app-two' })); }
    const recent = await chats.dispatch('chat.recent', { limit: 2 });
    assert.equal(recent.length, 2);
    const row = recent.find(chat => chat.id === busy.id);
    assert.ok(row, 'The queued chat dropped off the recent list');
    assert.equal(row.running, true);
    assert.equal(recent[0].id, busy.id, 'Running chats come first');
    assert.equal(recent[1].id, idle[2].id, 'Then the newest idle chat');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the timed recent chat query returns saved counts without recording message text', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'recent-timing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const queries = [];
  const chats = await history(dir, { trackDbQuery: input => ({ end: outcome => queries.push({ input, outcome }) }) });
  try {
    const appId = 'app-one';
    const { id } = await chats.dispatch('chat.create', { appId });
    await chats.dispatch('chat.save', { appId, id,
      message: { id: 'fixture-one', role: 'user', content: 'Private fixture text', createdAt: 1 } });
    const before = queries.length;
    const recent = await chats.dispatch('chat.recent', {});
    assert.equal(recent.find(chat => chat.id === id).messageCount, 1);
    assert.equal(queries.length - before, 1);
    assert.doesNotMatch(JSON.stringify(queries), /Private fixture text|SELECT .* FROM/i);
  } finally { chats.close(); }
});
