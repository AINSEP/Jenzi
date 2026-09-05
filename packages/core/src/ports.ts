/**
 * Capability ports — the narrow, rigid interfaces a provider can implement.
 *
 * A provider (e.g. SQLite, Supabase, Better Auth) declares WHICH of these it
 * satisfies in its provider manifest, and must implement the matching port.
 * This is the "rigid core, flexible edges" rule: ports are stable; providers swap.
 */

export type Capability = "db" | "auth" | "storage" | "realtime";

/** Minimal row shape used by the prototype DB port. */
export type Row = Record<string, unknown>;

export interface DbPort {
  readonly capability: "db";
  /** Run a parameterized query and return rows. */
  query(sql: string, params?: unknown[]): Promise<Row[]>;
  /** Run a statement (INSERT/UPDATE/DELETE/DDL); returns affected count. */
  exec(sql: string, params?: unknown[]): Promise<number>;
}

export interface AuthPort {
  readonly capability: "auth";
  /** Resolve the current principal from an opaque session token. */
  verify(token: string): Promise<{ userId: string } | null>;
}

export interface StoragePort {
  readonly capability: "storage";
  put(key: string, data: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
}

export interface RealtimePort {
  readonly capability: "realtime";
  publish(channel: string, payload: unknown): Promise<void>;
}

export type AnyPort = DbPort | AuthPort | StoragePort | RealtimePort;

/** Map a capability name to its port type. */
export interface PortByCapability {
  db: DbPort;
  auth: AuthPort;
  storage: StoragePort;
  realtime: RealtimePort;
}
