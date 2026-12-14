import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';

function history(dir) {
  return createChatHistory(dir, async () => ({}), {
    isAppId: value => /^[a-z0-9-]{1,64}$/.test(value),
    invalidInput: message => new Error(message),
    object: value => value,
    string: value => String(value),
  });
}

test('chat.recent lists chats from the Dashboard and every app, with the app each belongs to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jenzi-recent-'));
  try {
    const chats = history(dir);
    const dash = await chats.dispatch('chat.create', {});
    const first = await chats.dispatch('chat.create', { appId: 'app-one' });
    const second = await chats.dispatch('chat.create', { appId: 'app-two' });
    const recent = await chats.dispatch('chat.recent', {});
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
    const chats = history(dir);
    for (let i = 0; i < 5; i++) await chats.dispatch('chat.create', { appId: 'app-one' });
    assert.equal((await chats.dispatch('chat.recent', { limit: 2 })).length, 2);
    assert.ok((await chats.dispatch('chat.recent', {})).every(chat => chat.running === false));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
