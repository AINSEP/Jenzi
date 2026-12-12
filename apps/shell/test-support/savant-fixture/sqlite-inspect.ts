// Read-only inspection for migration assertions in the Vitest fixture.
// The builtin is required from Node, like the test repository, so Vite never resolves node:sqlite.

import { createRequire } from 'node:module';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export function inspectSqlite(path: string): { version: number; indexes: string[] } {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(entry => String(entry.name));
    return { version: Number(row?.user_version ?? 0), indexes };
  } finally { db.close(); }
}
