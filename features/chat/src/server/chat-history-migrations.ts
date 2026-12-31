import type { SQLOutputValue } from 'node:sqlite';
import type { SqliteDb, SqliteSyncStatement } from '@jini-ai/core/contracts/storage';
import type { KyselyKernel } from '@jini-ai/db/kernel';
import { runMigrations, sourceChecksum } from '@jini-ai/db/migrate';

// Migration 0001 freezes Jini's @jini-ai/chat/store/sqlite CHAT_HISTORY_DDL at
// 0.7.8, with Jenzi's compatibility cursor column. Never read live library DDL
// into an already-numbered migration.
const conversationColumns = { pinned_at: 'INTEGER' };
const messageColumns = { run_id: 'TEXT', run_status: 'TEXT', last_run_event_id: 'TEXT' };
const historyDdl = `
CREATE TABLE IF NOT EXISTS ai_chats (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('user','guest')),
  owner_id TEXT NOT NULL,
  title TEXT,
  title_source TEXT NOT NULL DEFAULT 'fallback' CHECK (title_source IN ('fallback','generated','manual')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER,
  pinned_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ai_chats_owner ON ai_chats(scope_id, owner_kind, owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_chats_owner_cleanup ON ai_chats(scope_id, owner_kind, owner_id, pinned_at, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_chats_expiry ON ai_chats(expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS ai_chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  agent_id TEXT,
  agent_name TEXT,
  events_json TEXT,
  attachments_json TEXT,
  run_id TEXT,
  run_status TEXT,
  last_run_event_id TEXT,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  UNIQUE (conversation_id, position)
);
CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_order ON ai_chat_messages(conversation_id, position);
CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_active ON ai_chat_messages(role, run_status, id)
  WHERE run_status IN ('queued', 'running');
`;

export type HistoryDatabase = Pick<SqliteDb, 'exec' | 'inTransaction' | 'close'> & {
  prepare(sql: string): SqliteSyncStatement<unknown[], Record<string, SQLOutputValue>>;
};

function addMissingColumns(db: HistoryDatabase, table: 'ai_chats' | 'ai_chat_messages', columns: Record<string, string>) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name));
  if (!existing.size) return; // The frozen DDL will create a fresh table.
  for (const [column, type] of Object.entries(columns)) {
    if (!existing.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

export function migrateChatHistory<DB>(db: HistoryDatabase, kernel: KyselyKernel<DB>) {
  return runMigrations(kernel, [{
    id: '0001_chat_history',
    checksum: sourceChecksum({ text: JSON.stringify({ conversationColumns, messageColumns, historyDdl }) }),
    async up() {
      // This is the same SQLite connection the runner locked for the ledger transaction.
      // For an already migrated profile, record the step and leave the schema and marker alone.
      if (Number(db.prepare('PRAGMA user_version').get()?.user_version) >= 1) return;
      // Index creation already needs the new columns, even before a transcript is read.
      addMissingColumns(db, 'ai_chats', conversationColumns);
      addMissingColumns(db, 'ai_chat_messages', messageColumns);
      db.exec(historyDdl);
      // Older Jenzi releases still use this marker to recognize the v1 schema.
      db.exec('PRAGMA user_version = 1');
    },
  }], { ledgerTable: 'jenzi_chat_history_migrations', appName: 'Jenzi', historyCheck: 'ordered-prefix' });
}
