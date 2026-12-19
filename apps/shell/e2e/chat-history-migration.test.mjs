import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';

// ecd20bf^ delegates to Jini rather than embedding DDL. Freeze the legacy table
// layout from that adapter, omitting the columns absent in the reported profiles.
function seedLegacyHistory(file, runColumn, pinnedColumn) {
  using db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE ai_chats (
      id TEXT PRIMARY KEY, scope_id TEXT NOT NULL,
      owner_kind TEXT NOT NULL CHECK (owner_kind IN ('user','guest')),
      owner_id TEXT NOT NULL, title TEXT,
      title_source TEXT NOT NULL DEFAULT 'fallback' CHECK (title_source IN ('fallback','generated','manual')),
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER${pinnedColumn}
    );
    CREATE INDEX idx_ai_chats_owner ON ai_chats(scope_id, owner_kind, owner_id, updated_at DESC);
    CREATE INDEX idx_ai_chats_expiry ON ai_chats(expires_at) WHERE expires_at IS NOT NULL;
    CREATE TABLE ai_chat_messages (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL,
      agent_id TEXT, agent_name TEXT, events_json TEXT, attachments_json TEXT, ${runColumn}
      position INTEGER NOT NULL, created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER,
      UNIQUE (conversation_id, position)
    );
    CREATE INDEX idx_ai_chat_messages_order ON ai_chat_messages(conversation_id, position);
    INSERT INTO ai_chats (id, scope_id, owner_kind, owner_id, title, title_source, created_at, updated_at)
      VALUES ('thread-a', 'agent', 'user', 'jenzi-operator', 'Saved title', 'manual', 1, 2);
    INSERT INTO ai_chat_messages (id, conversation_id, role, content, position, created_at)
      VALUES ('old-user', 'thread-a', 'user', 'Saved question', 0, 1),
             ('old-assistant', 'thread-a', 'assistant', 'Saved answer', 1, 2);
  `);
}

function snapshot(file) {
  using db = new DatabaseSync(file, { readOnly: true });
  return {
    schemaVersion: db.prepare('PRAGMA schema_version').get(),
    version: db.prepare('PRAGMA user_version').get(),
    chats: db.prepare('SELECT * FROM ai_chats').all(),
    messages: db.prepare('SELECT * FROM ai_chat_messages ORDER BY position').all(),
    runs: db.prepare('SELECT * FROM jenzi_chat_runs').all(),
    frames: db.prepare('SELECT * FROM jenzi_chat_run_frames ORDER BY seq').all(),
  };
}

function migrations(file) {
  using db = new DatabaseSync(file, { readOnly: true });
  return db.prepare('SELECT id, checksum FROM jenzi_chat_history_migrations').all();
}

const variants = [
  ['without either run column', '', ', pinned_at INTEGER'],
  ['with only run_id', 'run_id TEXT,', ', pinned_at INTEGER'],
  ['with only run_status', 'run_status TEXT,', ', pinned_at INTEGER'],
  ['without run columns or pinned_at', '', ''],
];
for (const [variant, runColumn, pinnedColumn] of variants) test(`upgrades legacy chat history ${variant}, saves a reply and reopens without changes`, async () => {
  const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-chat-migration-'));
  const file = join(dir, 'chat-history.sqlite');
  const open = () => createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
    object: value => value, string: value => String(value ?? ''),
  });
  const read = history => history.dispatch('chat.messages', { id: 'thread-a' });
  try {
    seedLegacyHistory(file, runColumn, pinnedColumn);
      const history = await open();
    let saved;
    try {
      assert.partialDeepStrictEqual(await read(history), [
        { id: 'old-user', content: 'Saved question' }, { id: 'old-assistant', content: 'Saved answer' },
      ]);
      const { row } = history.runs.claim({ owner: 'jenzi-operator', scope: 'agent', thread: 'thread-a', replyId: 'new-reply' }, 'test');
      history.runs.checkpoint(row.runId, 'agent', { kind: 'text', text: 'New reply' });
      history.runs.checkpoint(row.runId, 'end', { status: 'succeeded' }, 'succeeded');
      saved = await read(history);
      assert.partialDeepStrictEqual(saved, [
        { id: 'old-user', content: 'Saved question' }, { id: 'old-assistant', content: 'Saved answer' },
        { id: 'new-reply', content: 'New reply', runStatus: 'succeeded' },
      ]);
    } finally { history.close(); }
    const before = snapshot(file);
    assert.equal(before.version.user_version, 1);
    assert.partialDeepStrictEqual(migrations(file), [{ id: '0001_chat_history' }]);
    assert.partialDeepStrictEqual({ ...before.chats[0] }, { title: 'Saved title', title_source: 'manual', pinned_at: null });
    assert.equal(before.messages[0].last_run_event_id, null);
    const reopened = await open();
    try { assert.deepEqual(await read(reopened), saved); }
    finally { reopened.close(); }
    assert.deepEqual(snapshot(file), before);

    if (variant === variants[0][0]) {
      // Simulate a profile that already migrated with the old user_version-only runner.
      {
        using db = new DatabaseSync(file);
        db.exec('DROP TABLE jenzi_chat_history_migrations');
      }
      const adopted = await open();
      try { assert.deepEqual(await read(adopted), saved); }
      finally { adopted.close(); }
      const { schemaVersion: _newVersion, ...afterAdoption } = snapshot(file);
      const { schemaVersion: _oldVersion, ...beforeAdoption } = before;
      assert.deepEqual(afterAdoption, beforeAdoption);
      assert.partialDeepStrictEqual(migrations(file), [{ id: '0001_chat_history' }]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
