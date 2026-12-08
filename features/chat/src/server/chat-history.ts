import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { SqliteClient } from '@jini-ai/core/contracts/storage';
import { deriveConversationTitle, type ChatMessage } from '@jini-ai/chat/core';
import { createSqliteChatStore, ensureChatHistoryTables, type ChatDatabase } from '@jini-ai/chat/store/sqlite';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';

// Bind Jini's SQLite port to the Node/Electron runtime's built-in driver.
function openDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const name = join(dataDir, 'chat-history.sqlite');
  const db = new DatabaseSync(name);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    ensureChatHistoryTables({ db });
    // Keep the older marker as a reservation for profiles that already ran the first implementation.
    db.exec('CREATE TABLE IF NOT EXISTS jenzi_chat_imports (id TEXT PRIMARY KEY, scope TEXT NOT NULL)');
    db.exec(`CREATE TABLE IF NOT EXISTS jenzi_chat_import_receipts (
      scope TEXT NOT NULL, legacy_id TEXT NOT NULL, fingerprint TEXT NOT NULL, conversation_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY (scope, legacy_id, fingerprint)
    )`);
  } catch (error) {
    db.close();
    throw error;
  }
  const client: SqliteClient = {
    name, memory: false,
    get inTransaction() { return db.isTransaction; },
    exec: (sql) => db.exec(sql),
    pragma: (sql) => db.exec('PRAGMA ' + sql),
    close: () => db.close(),
    backup: (file) => backup(db, file),
    prepare(sql) {
      const stmt = db.prepare(sql);
      // Jini's better-sqlite3-shaped kernel binds positional parameters as one array.
      // node:sqlite expects positional values as separate arguments instead.
      const bind = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as SQLInputValue[];
      return { reader: stmt.columns().length > 0,
        all: (...params) => stmt.all(...bind(params)),
        run: (...params) => stmt.run(...bind(params)),
        iterate: (...params) => stmt.iterate(...bind(params)) };
    },
  };
  return { db, client, kernel: sqliteKernel<ChatDatabase>({ source: client }) };
}

export function createChatHistory(dataDir: string, readApp: (id: string) => Promise<unknown>, {
  isAppId, invalidInput, object, string,
}: {
  isAppId: (value: string) => boolean;
  invalidInput: (message: string) => Error;
  object: (value: unknown) => Record<string, unknown>;
  string: (value: unknown, max: number) => string;
}) {
  function chatId(value: unknown) {
    if (typeof value !== 'string' || !isAppId(value)) throw invalidInput('Invalid chat thread.');
    return value;
  }

  function chatMessage(value: unknown, contentLimit = 64_000): ChatMessage {
    const row = object(value);
    if (row.role !== 'user' && row.role !== 'assistant') throw invalidInput('Invalid chat role.');
    if (!string(row.id, 128)) throw invalidInput('Invalid chat message ID.');
    string(row.content, contentLimit);
    if (row.runStatus !== undefined && !['queued', 'running', 'succeeded', 'failed', 'canceled'].includes(String(row.runStatus))) {
      throw invalidInput('Invalid chat run status.');
    }
    return row as unknown as ChatMessage;
  }

  let connection: ReturnType<typeof openDatabase> | undefined;
  async function dispatch(tool: string, input: Record<string, unknown>) {
    const appId = input.appId === undefined ? undefined : chatId(input.appId);
    if (appId) await readApp(appId);
    const scopeId = appId ?? 'agent';
    const { db, kernel } = connection ??= openDatabase(dataDir);
    const store = createSqliteChatStore({ kernel, scope: { scopeId, ownerKind: 'user', ownerId: 'jenzi-operator' }, clock: { nowMs: Date.now } });
    switch (tool) {
      case 'chat.list': return store.list();
      case 'chat.create': return store.create({ id: randomUUID() });
      case 'chat.messages': return store.messages({ conversationId: chatId(input.id) });
      case 'chat.rename': {
        const title = string(input.title, 50).trim();
        if (!title) throw invalidInput('Enter a chat title.');
        await store.rename({ id: chatId(input.id), title });
        return {};
      }
      case 'chat.delete': {
        await store.delete({ id: chatId(input.id) });
        return {};
      }
      case 'chat.save': {
        const conversationId = chatId(input.id);
        const message = chatMessage(input.message);
        const saved = await store.appendMessage({ conversationId, message });
        if (!saved) throw invalidInput('This chat is no longer available.');
        if (saved.role === 'user' && (await store.get({ id: conversationId }))?.titleSource === 'fallback') {
          const title = deriveConversationTitle({ prompt: saved.content });
          if (title) await store.rename({ id: conversationId, title }, { source: 'generated' });
        }
        return {};
      }
      case 'chat.import': {
        const legacyId = input.id === undefined ? '' : chatId(input.id);
        if (!Array.isArray(input.messages) || input.messages.length > 60) throw invalidInput('Invalid legacy chat transcript.');
        const snapshot = JSON.stringify(input.messages);
        if (Buffer.byteLength(snapshot) > 350_000) throw invalidInput('Invalid legacy chat transcript.');
        const messages = input.messages.map((row) => chatMessage(row, 350_000));
        const fingerprint = createHash('sha256').update(snapshot).digest('hex');
        // Build the conversation and its exact-snapshot receipt in the same borrowed Jini transaction.
        // A changed legacy snapshot gets a separate chat instead of overwriting a live or deleted one.
        return kernel.transaction(async () => {
          const receipt = db.prepare('SELECT 1 FROM jenzi_chat_import_receipts WHERE scope = ? AND legacy_id = ? AND fingerprint = ?');
          if (receipt.get(scopeId, legacyId, fingerprint)) return {};
          const reserved = legacyId && (db.prepare('SELECT 1 FROM ai_chats WHERE id = ?').get(legacyId)
            || db.prepare('SELECT 1 FROM jenzi_chat_imports WHERE id = ?').get(legacyId)
            || db.prepare('SELECT 1 FROM jenzi_chat_import_receipts WHERE conversation_id = ?').get(legacyId));
          const id = legacyId && !reserved ? legacyId : randomUUID();
          const first = messages.find(({ role }) => role === 'user');
          const title = first && deriveConversationTitle({ prompt: first.content });
          await store.create({ id, ...(title ? { title, titleSource: 'generated' as const } : {}) });
          const occupied = db.prepare('SELECT 1 FROM ai_chat_messages WHERE id = ?');
          for (const message of messages) {
            const messageId = occupied.get(message.id) ? randomUUID() : message.id;
            const runStatus = message.runStatus === 'running' || message.runStatus === 'queued' ? 'canceled' : message.runStatus;
            const saved = await store.appendMessage({ conversationId: id, message: { ...message, id: messageId, runStatus } });
            if (!saved || saved.role !== message.role || saved.content !== message.content) {
              throw invalidInput('The legacy chat could not be imported without changing its transcript.');
            }
          }
          db.prepare('INSERT INTO jenzi_chat_import_receipts VALUES (?, ?, ?, ?)').run(scopeId, legacyId, fingerprint, id);
          return {};
        });
      }
      default: throw invalidInput('Unknown chat action.');
    }
  }
  return { dispatch, close: () => connection?.client.close() };
}
