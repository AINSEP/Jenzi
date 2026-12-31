import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { promisify } from 'node:util';
import { constants, gunzipSync, gzip } from 'node:zlib';
import type { SqliteClient } from '@jini-ai/core/contracts/storage';
import { assistantContentFromEvents, deriveConversationTitle, redactUserMessage, type AgentEvent, type ChatMessage, type ChatRunStatus } from '@jini-ai/chat/core';
import { createChatMaintenanceForKernel } from '@jini-ai/chat/store/runtime';
import { createSqliteChatStore, type ChatDatabase } from '@jini-ai/chat/store/sqlite';
import { sqliteKernel } from '@jini-ai/db/kernel/sqlite';
import { migrateChatHistory } from './chat-history-migrations.ts';
import { withFailureNotice } from '../terminal-notice.ts';
import { resolveCitation } from '../workspace-citations.ts';

/** Restore bounded evidence from the interrupted reply, never thoughts, tool arguments or attachments. */
function retryContext(events: AgentEvent[]) {
  const names = new Map<string, string>();
  const results: string[] = [];
  for (const event of events) {
    if (event.kind === 'tool_use') names.set(event.id, event.name);
    if (event.kind === 'tool_result') {
      const name = names.get(event.toolUseId) ?? 'tool';
      results.push(`${name.slice(0, 100)} ${event.isError ? 'failed' : 'returned'} ${event.content.slice(0, 600)}`);
    }
  }
  const partial = assistantContentFromEvents({ events }).slice(-4000);
  return JSON.stringify({ partial, recentResults: results.slice(-8) });
}

type CleanReply = (events: AgentEvent[]) => AgentEvent[];

// jini-first: glue — Jenzi's reply ledger stores plain JSON or a lossless gzip BLOB.
const gzipFrame = promisify(gzip);
const largeFrameBytes = 16 * 1024;

function decodeFrame(data: unknown): unknown {
  return JSON.parse(data instanceof Uint8Array ? gunzipSync(data).toString('utf8') : String(data));
}

async function compressRunFrames(db: DatabaseSync, runId: string, signal: AbortSignal) {
  let after = 0;
  while (!signal.aborted) {
    await nextTurn();
    if (signal.aborted) return;
    // Read short pages by the existing run cursor, even if a reply has many small events.
    const rows = db.prepare(`SELECT seq, CASE WHEN kind = 'agent' AND typeof(data) = 'text'
      AND octet_length(data) >= ? THEN data END AS plain FROM jenzi_chat_run_frames
      WHERE runId = ? AND seq > ? ORDER BY seq LIMIT 8`).all(largeFrameBytes, runId, after);
    if (!rows.length) return;
    for (const { seq, plain } of rows) {
      after = Number(seq);
      if (typeof plain !== 'string') continue;
      const compressed = await gzipFrame(plain, { level: constants.Z_BEST_SPEED });
      if (signal.aborted) return;
      // Compare the source again after compression. A rewrite or deletion may have won the race.
      if (compressed.length < Buffer.byteLength(plain)) {
        db.prepare('UPDATE jenzi_chat_run_frames SET data = ? WHERE runId = ? AND seq = ? AND data = ?')
          .run(compressed, runId, after, plain);
      }
    }
  }
}

/** Rewrite saved reply events in place; sequence numbers, and so follower cursors, do not move. */
function rewriteFrames(db: DatabaseSync, runId: string, change: CleanReply) {
  const rows = db.prepare("SELECT seq, data FROM jenzi_chat_run_frames WHERE runId = ? AND kind = 'agent' ORDER BY seq").all(runId);
  const original = rows.map(row => decodeFrame(row.data) as AgentEvent);
  const before = original.map(event => JSON.stringify(event));
  const changed = change(original);
  const update = db.prepare('UPDATE jenzi_chat_run_frames SET data = ? WHERE runId = ? AND seq = ?');
  rows.forEach((row, index) => {
    const data = JSON.stringify(changed[index]);
    if (data !== before[index]) update.run(data, runId, Number(row.seq));
  });
}

/** Before recovery marks them failed, so a crash part-way through cleans them again at the next start. */
function cleanInterrupted(db: DatabaseSync, cleanReply: CleanReply) {
  for (const row of db.prepare("SELECT runId FROM jenzi_chat_runs WHERE status IN ('queued','running')").all()) {
    try {
      db.exec('BEGIN IMMEDIATE');
      rewriteFrames(db, String(row.runId), cleanReply);
      db.exec('COMMIT');
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK');
      // No error details: a parse error can quote reply text.
      console.warn('Jenzi could not clean keys from an interrupted reply.');
    }
  }
}

// Bind Jini's SQLite port to the Node/Electron runtime's built-in driver.
async function openDatabase(dataDir: string, cleanReply: CleanReply) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const name = join(dataDir, 'chat-history.sqlite');
  const db = new DatabaseSync(name);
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
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    const kernel = sqliteKernel<ChatDatabase>({ source: client });
    await migrateChatHistory(db, kernel);
    // Keep the older marker as a reservation for profiles that already ran the first implementation.
    db.exec('CREATE TABLE IF NOT EXISTS jenzi_chat_imports (id TEXT PRIMARY KEY, scope TEXT NOT NULL)');
    db.exec(`CREATE TABLE IF NOT EXISTS jenzi_chat_import_receipts (
      scope TEXT NOT NULL, legacy_id TEXT NOT NULL, fingerprint TEXT NOT NULL, conversation_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY (scope, legacy_id, fingerprint)
    )`);
    db.exec(`CREATE TABLE IF NOT EXISTS jenzi_chat_runs (
      runId TEXT PRIMARY KEY, owner TEXT NOT NULL, scope TEXT NOT NULL,
      thread TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE, replyId TEXT NOT NULL,
      fingerprint TEXT NOT NULL, status TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
      UNIQUE(owner, scope, thread, replyId)
    );
    CREATE TABLE IF NOT EXISTS jenzi_chat_creations (
      appId TEXT PRIMARY KEY, runId TEXT NOT NULL REFERENCES jenzi_chat_runs(runId) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS jenzi_chat_creation_retries (
      runId TEXT PRIMARY KEY REFERENCES jenzi_chat_runs(runId) ON DELETE CASCADE,
      appId TEXT NOT NULL REFERENCES jenzi_chat_creations(appId) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS jenzi_chat_run_frames (
      runId TEXT NOT NULL REFERENCES jenzi_chat_runs(runId) ON DELETE CASCADE,
      seq INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (runId, seq)
    );`);
    cleanInterrupted(db, cleanReply);
    db.exec(`BEGIN IMMEDIATE;
    INSERT INTO jenzi_chat_run_frames
      SELECT runId, seq + 1, 'end', '{"status":"failed","error":"The shell restarted before this reply finished."}'
      FROM jenzi_chat_runs WHERE status IN ('queued','running');
    UPDATE ai_chat_messages SET run_status = 'failed', ended_at = unixepoch() * 1000
      WHERE id IN (SELECT runId FROM jenzi_chat_runs WHERE status IN ('queued','running'));
    UPDATE jenzi_chat_runs SET status = 'failed', seq = seq + 1 WHERE status IN ('queued','running');
    COMMIT;`);
    return { db, client, kernel };
  } catch (error) {
    db.close();
    throw error;
  }
}


export async function createChatHistory(dataDir: string, readApp: (id: string) => Promise<unknown>, {
  isAppId, invalidInput, object, string, workspace, cleanReply, onDeleted,
}: {
  isAppId: (value: string) => boolean;
  invalidInput: (message: string) => Error;
  object: (value: unknown) => Record<string, unknown>;
  string: (value: unknown, max: number) => string;
  /** The host's secret clean-up for replies that a restart interrupted. */
  cleanReply: CleanReply;
  /** Told after the owner's delete, so the host can remove what else it kept for that chat. */
  onDeleted?: (chatId: string) => void;
  workspace?: { root: (id: string) => Promise<string>; readSource: (id: string) => Promise<{ files: object }> };
}) {
  function chatId(value: unknown) {
    if (typeof value !== 'string' || !isAppId(value)) throw invalidInput('Invalid chat thread.');
    return value;
  }

  function chatMessage(value: unknown): ChatMessage {
    const row = object(value);
    if (row.role !== 'user' && row.role !== 'assistant') throw invalidInput('Invalid chat role.');
    if (!string(row.id, 128)) throw invalidInput('Invalid chat message ID.');
    string(row.content, Number.MAX_SAFE_INTEGER);
    if (row.runStatus !== undefined && !['queued', 'running', 'succeeded', 'failed', 'canceled'].includes(String(row.runStatus))) {
      throw invalidInput('Invalid chat run status.');
    }
    return row as unknown as ChatMessage;
  }

  const connection = await openDatabase(dataDir, cleanReply);
  const database = () => connection.db;
  const closing = new AbortController();
  async function compressFinishedFrames(signal: AbortSignal) {
    const active = AbortSignal.any([signal, closing.signal]);
    let after = 0;
    while (!active.aborted) {
      await nextTurn();
      if (active.aborted) return;
      const page = database().prepare('SELECT rowid, runId, status FROM jenzi_chat_runs WHERE rowid > ? ORDER BY rowid LIMIT 16').all(after);
      if (!page.length) return;
      for (const row of page) {
        after = Number(row.rowid);
        if (row.status === 'succeeded' || row.status === 'failed' || row.status === 'canceled') {
          await compressRunFrames(database(), String(row.runId), active);
        }
      }
    }
  }
  function transaction<T>(work: (db: DatabaseSync) => T): T {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try { const value = work(db); db.exec('COMMIT'); return value; }
    catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
  }
  function lookup(key: { owner: string; scope: string; thread: string; replyId: string }) {
    return database().prepare('SELECT * FROM jenzi_chat_runs WHERE owner = ? AND scope = ? AND thread = ? AND replyId = ?')
      .get(key.owner, key.scope, key.thread, key.replyId) as ReturnType<typeof byId>;
  }
  function byId(owner: string, runId: string, scope: string, thread: string) {
    return database().prepare('SELECT * FROM jenzi_chat_runs WHERE owner = ? AND runId = ? AND scope = ? AND thread = ?')
      .get(owner, runId, scope, thread) as {
      owner: string; scope: string; thread: string; replyId: string; runId: string; fingerprint: string; status: ChatRunStatus; seq: number;
    } | undefined;
  }
  function frames(runId: string, after: number) {
    const rows = database().prepare('SELECT seq, kind, data FROM jenzi_chat_run_frames WHERE runId = ? AND seq > ? ORDER BY seq').all(runId, after);
    return rows.map(row => ({ seq: Number(row.seq), kind: String(row.kind), data: decodeFrame(row.data) }));
  }
  function events(runId: string): AgentEvent[] {
    return database().prepare("SELECT data FROM jenzi_chat_run_frames WHERE runId = ? AND kind = 'agent' ORDER BY seq")
      .all(runId).map(row => decodeFrame(row.data) as AgentEvent);
  }
  const runs = {
    lookup, byId, frames, events,
    retry(key: Parameters<typeof lookup>[0], failedReplyId: string) {
      const current = lookup(key);
      const failed = lookup({ ...key, replyId: failedReplyId });
      if (!current || current.status !== 'running') throw invalidInput('This retry is no longer active.');
      // Imported turns have no authoritative tool ledger. Keep ordinary chat usable
      // without treating a name or an ID in the transcript as workspace authority.
      if (!failed) return { appId: undefined, context: '' };
      const db = database();
      const previous = db.prepare(`SELECT id FROM ai_chat_messages WHERE conversation_id = ? AND run_id IS NOT NULL
        AND position < (SELECT position FROM ai_chat_messages WHERE id = ?) ORDER BY position DESC LIMIT 1`)
        .get(key.thread, current.runId);
      if (failed.status !== 'failed' || previous?.id !== failed.runId) {
        throw invalidInput('This is no longer the last interrupted reply. Reopen the chat before retrying.');
      }
      const links = db.prepare(`SELECT appId FROM jenzi_chat_creations WHERE runId = ?
        UNION SELECT appId FROM jenzi_chat_creation_retries WHERE runId = ?`).all(failed.runId, failed.runId);
      const appId = key.scope === 'agent' && links.length === 1 ? String(links[0].appId) : undefined;
      if (appId) db.prepare('INSERT INTO jenzi_chat_creation_retries (runId, appId) VALUES (?, ?)').run(current.runId, appId);
      return { appId, context: retryContext(events(failed.runId)) };
    },
    /** Project settled owner receipts only. Never load chat text, titles, tool frames
     * or the prompt fingerprint to answer a question about recent runs. */
    recentRuns(owner: string, appId: string | undefined, limit: number) {
      const rows = database().prepare(`SELECT r.runId, r.scope, r.status,
          COALESCE(m.started_at, m.created_at) AS startedAt, m.ended_at AS endedAt,
          CASE WHEN r.status != 'succeeded' AND json_valid(f.data) THEN f.data END AS endFrame
        FROM jenzi_chat_runs r
        JOIN ai_chats c ON c.id = r.thread AND c.owner_kind = 'user' AND c.owner_id = r.owner AND c.scope_id = r.scope
        JOIN ai_chat_messages m ON m.id = r.runId AND m.conversation_id = r.thread AND m.run_id = r.runId
        LEFT JOIN jenzi_chat_run_frames f ON f.runId = r.runId AND f.seq = r.seq AND f.kind = 'end'
        WHERE r.owner = ? AND (? IS NULL OR r.scope = ?) AND r.status IN ('succeeded','failed','canceled')
        ORDER BY m.ended_at DESC, r.rowid DESC LIMIT ?`).all(owner, appId ?? null, appId ?? null, limit);
      return rows.map(row => {
        const receipt = row.endFrame === null ? undefined : decodeFrame(row.endFrame) as { error?: unknown } | null;
        return { runId: String(row.runId), status: String(row.status),
          startedAt: Number(row.startedAt), endedAt: row.endedAt === null ? undefined : Number(row.endedAt),
          appId: row.scope === 'agent' ? undefined : String(row.scope),
          error: typeof receipt?.error === 'string' ? receipt.error : undefined };
      });
    },
    linkCreation(owner: string, thread: string, replyId: string, appId: string) {
      const run = lookup({ owner, thread, replyId, scope: 'agent' });
      if (!run || run.status !== 'running') throw invalidInput('The creation turn is no longer active.');
      database().prepare('INSERT INTO jenzi_chat_creations (appId, runId) VALUES (?, ?)').run(appId, run.runId);
    },
    claim(key: Parameters<typeof lookup>[0], fingerprint: string, agentId?: string) {
      return transaction(db => {
        const existing = lookup(key);
        if (existing) return { row: existing, won: false };
        if (!db.prepare("SELECT 1 FROM ai_chats WHERE id = ? AND scope_id = ? AND owner_kind = 'user' AND owner_id = ?")
          .get(key.thread, key.scope, key.owner)) throw invalidInput('This chat is no longer available.');
        const runId = randomUUID();
        db.prepare("INSERT INTO jenzi_chat_runs (runId, owner, scope, thread, replyId, fingerprint, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')")
          .run(runId, key.owner, key.scope, key.thread, key.replyId, fingerprint);
        // Jini's message IDs are globally unique. Store the run UUID internally and
        // project the scoped client reply ID at the host's history boundary.
        const now = Date.now();
        db.prepare(`INSERT INTO ai_chat_messages (id, conversation_id, role, content, agent_id, run_id, run_status, position, created_at)
          VALUES (?, ?, 'assistant', '', ?, ?, 'queued', (SELECT COALESCE(MAX(position), -1) + 1
            FROM ai_chat_messages WHERE conversation_id = ?), ?)`).run(runId, key.thread, agentId ?? null, runId, key.thread, now);
        db.prepare('UPDATE ai_chats SET updated_at = ? WHERE id = ?').run(now, key.thread);
        return { row: byId(key.owner, runId, key.scope, key.thread)!, won: true };
      });
    },
    rewrite(runId: string, change: CleanReply) {
      transaction(db => rewriteFrames(db, runId, change));
    },
    checkpoint(runId: string, kind: 'status' | 'agent' | 'end', data: unknown, status?: Exclude<ChatRunStatus, 'queued'>) {
      transaction(db => {
        db.prepare('UPDATE jenzi_chat_runs SET seq = seq + 1, status = COALESCE(?, status) WHERE runId = ?').run(status ?? null, runId);
        db.prepare('INSERT INTO jenzi_chat_run_frames SELECT runId, seq, ?, ? FROM jenzi_chat_runs WHERE runId = ?')
          .run(kind, JSON.stringify(data), runId);
        if (status === 'running') {
          db.prepare('UPDATE ai_chat_messages SET run_status = ?, started_at = ? WHERE id = ?').run(status, Date.now(), runId);
        } else if (status) {
          db.prepare('UPDATE ai_chat_messages SET run_status = ?, content = ?, ended_at = ? WHERE id = ?')
            .run(status, assistantContentFromEvents({ events: events(runId) }), Date.now(), runId);
        }
      });
      if (kind === 'end' && status && status !== 'running') {
        // Chat runs clean the plain events before their terminal checkpoint commits.
        void compressRunFrames(database(), runId, closing.signal).catch(() => {
          console.warn('Jenzi could not compress a saved reply.');
        });
      }
    },
  };
  /** Newest chats across the Dashboard and every app, running ones first so they never drop off the limit. */
  function recentChats(limit: number) {
    const rows = database().prepare(`SELECT c.id, c.scope_id, c.title, c.updated_at,
        EXISTS (SELECT 1 FROM jenzi_chat_runs r WHERE r.thread = c.id AND r.status IN ('queued', 'running')) AS running
      FROM ai_chats c WHERE c.owner_kind = 'user' AND c.owner_id = 'jenzi-operator'
      ORDER BY running DESC, c.updated_at DESC LIMIT ?`).all(limit);
    return rows.map(row => ({ id: String(row.id), appId: row.scope_id === 'agent' ? null : String(row.scope_id),
      title: typeof row.title === 'string' ? row.title : null, updatedAt: Number(row.updated_at), running: Number(row.running) === 1 }));
  }
  async function dispatch(tool: string, input: Record<string, unknown>) {
    if (tool === 'chat.recent') {
      const limit = typeof input.limit === 'number' && Number.isInteger(input.limit) ? Math.max(input.limit, 1) : 20;
      return recentChats(limit);
    }
    const appId = input.appId === undefined ? undefined : chatId(input.appId);
    if (appId) await readApp(appId);
    if (tool === 'chat.file_links' && appId && input.runId !== undefined) {
      const row = byId('jenzi-operator', string(input.runId, 36), appId, string(input.thread, 128));
      if (!row) return [];
      const last = frames(row.runId, row.seq - 1)[0];
      if (last?.kind !== 'end') return [];
      return (last.data as { savedFiles?: { fileId: string; path: string }[] }).savedFiles ?? [];
    }
    if (tool === 'chat.file_links') {
      if (!appId || !workspace || !Array.isArray(input.targets) || input.targets.length > 32) throw invalidInput('Invalid workspace citations.');
      const targets = input.targets.map(target => string(target, 2048));
      const root = await workspace.root(appId);
      const roots = [root, await realpath(root)];
      const { files } = await workspace.readSource(appId);
      return targets.flatMap(target => resolveCitation(target, roots, files) ?? []);
    }
    const scopeId = appId ?? 'agent';
    const { db, kernel } = connection;
    const owner = 'jenzi-operator';
    const store = createSqliteChatStore({ kernel, scope: { scopeId, ownerKind: 'user', ownerId: owner }, clock: { nowMs: Date.now } });
    switch (tool) {
      case 'chat.list': return store.list();
      case 'chat.creation': {
        if (!appId) throw invalidInput('Choose an app first.');
        const row = db.prepare(`SELECT r.thread FROM jenzi_chat_creations a JOIN jenzi_chat_runs r ON r.runId = a.runId
          WHERE a.appId = ? AND r.owner = ? AND r.scope = 'agent'`).get(appId, owner);
        return row ? { threadId: String(row.thread) } : null;
      }
      case 'chat.create': return store.create({ id: randomUUID() });
      case 'chat.messages': {
        const conversationId = chatId(input.id);
        const messages = await store.messages({ conversationId });
        return messages.map(message => {
          const row = message.runId && message.id === message.runId ? byId(owner, message.runId, scopeId, conversationId) : undefined;
          if (!row) return message;
          const receipt = row.status === 'failed' ? frames(row.runId, row.seq - 1)[0] : undefined;
          const error = receipt?.kind === 'end' ? (receipt.data as { error?: string })?.error : undefined;
          const savedEvents = withFailureNotice({ status: row.status, events: events(row.runId), error });
          return { ...message, id: row.replyId, events: savedEvents, runStatus: row.status, lastRunEventId: String(row.seq),
            content: assistantContentFromEvents({ events: savedEvents }) };
        });
      }
      case 'chat.rename': {
        const title = string(input.title, 50).trim();
        if (!title) throw invalidInput('Enter a chat title.');
        await store.rename({ id: chatId(input.id), title });
        return {};
      }
      case 'chat.delete': {
        const id = chatId(input.id);
        if (db.prepare("SELECT 1 FROM jenzi_chat_runs WHERE owner = ? AND scope = ? AND thread = ? AND status IN ('queued','running')")
          .get(owner, scopeId, id)) throw invalidInput('Wait for the reply to finish or stop it before deleting this chat.');
        await store.delete({ id });
        onDeleted?.(id);
        return {};
      }
      case 'chat.save': {
        const conversationId = chatId(input.id);
        const message = chatMessage(input.message);
        // A detached or stale browser can never overwrite the runner's projection.
        if (lookup({ owner, scope: scopeId, thread: conversationId, replyId: message.id }) ||
            byId(owner, message.id, scopeId, conversationId)) return {};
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
        if (!Array.isArray(input.messages)) throw invalidInput('Invalid legacy chat transcript.');
        const snapshot = JSON.stringify(input.messages);
        // The store removes pasted keys from user text. Do it here too, so the title and the
        // unchanged-transcript check below see what is really stored.
        const messages = input.messages.map((row) => redactUserMessage({ message: chatMessage(row) }).message);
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
  return { dispatch, runs, compressFinishedFrames,
    compactHistory: (signal: AbortSignal) =>
      createChatMaintenanceForKernel({ kernel: connection.kernel }).compactFinishedRuns?.({}, { signal }),
    close() { closing.abort(); connection.client.close(); },
  };
}
