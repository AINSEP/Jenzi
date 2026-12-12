// Test-only Board repositories. One scoped interface, two interchangeable adapters:
// memory for the ordinary suite and node:sqlite for the CI conformance run.

import { DatabaseSync } from 'node:sqlite';
import type { BoardSubmitResult } from '../../../../examples/linked-task-list/core/ports.ts';

export type BoardItemRecord = { id: string; title: string };
export type BoardRecord = { scope: string; revision: number; items: readonly BoardItemRecord[] };
export type StoredReceipt = { fingerprint: string; result: BoardSubmitResult };

/** One declared commit: the Board record, the fingerprint and the receipt it returns, together.
 * `expectedRevision` makes the write a compare-and-set, so two different keys cannot both win
 * against the same board snapshot. */
export type DeclaredCommit = {
  scope: string;
  expectedRevision: number;
  board: BoardRecord;
  key: string;
  fingerprint: string;
  result: BoardSubmitResult;
};

/** `receipt: null` means the board moved: re-read and declare again. */
export type CommitOutcome =
  | { applied: true; receipt: StoredReceipt }
  | { applied: false; receipt: StoredReceipt }
  | { applied: false; receipt: null };

export type BoardRepository = {
  read(scope: string): Promise<BoardRecord | null>;
  receipt(scope: string, key: string): Promise<StoredReceipt | null>;
  commit(entry: DeclaredCommit): Promise<CommitOutcome>;
  clearScope(scope: string): Promise<void>;
  close(): Promise<void>;
};

function conflictReceipt(existing: StoredReceipt): StoredReceipt {
  return {
    ...existing,
    result: { status: 'conflict', message: 'This request key was already used with a different payload.' },
  };
}

/** The first fixture adapter. It is explicitly non-durable: it lives for one process only. */
export function createMemoryBoardRepository(): BoardRepository {
  const boards = new Map<string, BoardRecord>();
  const receipts = new Map<string, StoredReceipt>();
  const receiptId = (scope: string, key: string) => scope + '\u0000' + key;
  return {
    async read(scope) { return boards.get(scope) ?? null; },
    async receipt(scope, key) { return receipts.get(receiptId(scope, key)) ?? null; },
    async commit(entry) {
      const existing = receipts.get(receiptId(entry.scope, entry.key));
      if (existing) {
        return { applied: false, receipt: existing.fingerprint === entry.fingerprint ? existing : conflictReceipt(existing) };
      }
      // The compare and the write run in one synchronous step, so no other commit can interleave.
      if ((boards.get(entry.scope)?.revision ?? 0) !== entry.expectedRevision) return { applied: false, receipt: null };
      boards.set(entry.scope, entry.board);
      const receipt = { fingerprint: entry.fingerprint, result: entry.result };
      receipts.set(receiptId(entry.scope, entry.key), receipt);
      return { applied: true, receipt };
    },
    async clearScope(scope) {
      boards.delete(scope);
      for (const id of [...receipts.keys()]) if (id.startsWith(scope + '\u0000')) receipts.delete(id);
    },
    async close() {},
  };
}

type MigrationTarget = 1 | 2;

/** Additive fixture migrations. v2 only adds an index, so every v1 row and receipt stays readable. */
function migrate(db: DatabaseSync, target: MigrationTarget) {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  const current = Number(row?.user_version ?? 0);
  if (current < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS boards (
        scope TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        items TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS receipts (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY (scope, key)
      );
      PRAGMA user_version = 1;
    `);
  }
  if (current < 2 && target >= 2) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS receipts_by_fingerprint ON receipts (scope, fingerprint);
      PRAGMA user_version = 2;
    `);
  }
}

/** A scoped SQLite adapter for the Node 24.22.3 CI fixture. One short transaction per commit. */
export function createSqliteBoardRepository({ path, version = 2 }: { path: string; version?: MigrationTarget }): BoardRepository {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  migrate(db, version);
  const readBoard = db.prepare('SELECT scope, revision, items FROM boards WHERE scope = ?');
  const readRevision = db.prepare('SELECT revision FROM boards WHERE scope = ?');
  const readReceipt = db.prepare('SELECT fingerprint, result FROM receipts WHERE scope = ? AND key = ?');
  const writeBoard = db.prepare(`INSERT INTO boards (scope, revision, items) VALUES (?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET revision = excluded.revision, items = excluded.items`);
  const writeReceipt = db.prepare('INSERT INTO receipts (scope, key, fingerprint, result) VALUES (?, ?, ?, ?)');
  const deleteBoard = db.prepare('DELETE FROM boards WHERE scope = ?');
  const deleteReceipts = db.prepare('DELETE FROM receipts WHERE scope = ?');

  function transaction<T>(run: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = run();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    async read(scope) {
      const row = readBoard.get(scope) as { scope: string; revision: number; items: string } | undefined;
      return row ? { scope: row.scope, revision: Number(row.revision), items: JSON.parse(row.items) as BoardItemRecord[] } : null;
    },
    async receipt(scope, key) {
      const row = readReceipt.get(scope, key) as { fingerprint: string; result: string } | undefined;
      return row ? { fingerprint: row.fingerprint, result: JSON.parse(row.result) as BoardSubmitResult } : null;
    },
    async commit(entry) {
      // BEGIN IMMEDIATE takes the write lock, so the receipt check, the revision compare and both
      // writes are one atomic step: no same-key or different-key race can lose an item.
      return transaction(() => {
        const row = readReceipt.get(entry.scope, entry.key) as { fingerprint: string; result: string } | undefined;
        if (row) {
          const existing = { fingerprint: row.fingerprint, result: JSON.parse(row.result) as BoardSubmitResult };
          return { applied: false, receipt: existing.fingerprint === entry.fingerprint ? existing : conflictReceipt(existing) };
        }
        const revision = readRevision.get(entry.scope) as { revision: number } | undefined;
        if (Number(revision?.revision ?? 0) !== entry.expectedRevision) return { applied: false, receipt: null };
        writeBoard.run(entry.scope, entry.board.revision, JSON.stringify(entry.board.items));
        writeReceipt.run(entry.scope, entry.key, entry.fingerprint, JSON.stringify(entry.result));
        return { applied: true, receipt: { fingerprint: entry.fingerprint, result: entry.result } };
      });
    },
    async clearScope(scope) {
      transaction(() => { deleteBoard.run(scope); deleteReceipts.run(scope); });
    },
    async close() { db.close(); },
  };
}
