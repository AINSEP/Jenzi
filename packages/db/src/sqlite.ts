import Database from "better-sqlite3";
import type { DbPort, Provider, ProviderManifest, Row, Capability, AnyPort } from "@chassis/core";

/**
 * SQLite provider — the zero-install default. Implements ONLY the `db`
 * capability. Same shape a Supabase provider would implement for `db`, plus
 * Supabase would additionally declare auth/storage/realtime.
 */
export class SqliteDb implements DbPort {
  readonly capability = "db" as const;
  private db: Database.Database;

  constructor(filename = "app.sqlite") {
    this.db = new Database(filename);
    this.db.pragma("journal_mode = WAL");
  }

  async query(sql: string, params: unknown[] = []): Promise<Row[]> {
    return this.db.prepare(sql).all(...(params as never[])) as Row[];
  }

  async exec(sql: string, params: unknown[] = []): Promise<number> {
    const info = this.db.prepare(sql).run(...(params as never[]));
    return info.changes;
  }

  raw(): Database.Database {
    return this.db;
  }
}

export function sqliteProvider(filename?: string): Provider {
  const port = new SqliteDb(filename);
  const manifest: ProviderManifest = { id: "sqlite", capabilities: ["db"] };
  return {
    manifest,
    port(capability: Capability): AnyPort {
      if (capability !== "db") throw new Error(`sqlite does not provide "${capability}"`);
      return port;
    },
  };
}
