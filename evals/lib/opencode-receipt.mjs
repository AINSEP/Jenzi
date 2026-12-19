import { readdirSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { opencodeEvalModel } from '../../features/chat/src/contract.ts';

const shellRequire = createRequire(new URL('../../apps/shell/package.json', import.meta.url));
const { pathContains } = shellRequire('@jini-ai/core/primitives');

const [provider, model] = opencodeEvalModel.split('/');

/** The OpenCode CLI's stored identity for the admitted Savant model. */
export const opencodeSubqIdentity = Object.freeze({ provider, model });

/** OpenCode mints `ses_…`; suffix-derived or loose stream IDs are rejected. */
export const nativeSessionPattern = /^ses_[\w-]+$/;

/** The exact installed 1.18.31 message schema. A flattened fake table is refused. */
const messageColumns = ['id', 'session_id', 'time_created', 'time_updated', 'data'];

/** A receipt failure with a stable, non-secret condition code. */
export class ReceiptError extends Error {
  constructor(code, message) {
    super(code + ': ' + message);
    this.name = 'ReceiptError';
    this.code = code;
  }
}

/**
 * Project the exact JSON scalar paths from the installed message table.
 *
 * Only these metadata paths are selected. `data` itself (which holds the
 * message body) and every text/part/tool payload stay in the database.
 *
 * @param {DatabaseSync} db An OpenCode database opened read-only.
 * @returns {{ table: 'message', sql: string }}
 * @throws {ReceiptError} `schema_mismatch` when the installed schema is absent
 */
export function projectReceiptQuery(db) {
  const columns = db.prepare('PRAGMA table_info("message")').all().map(row => row.name);
  for (const required of messageColumns) {
    if (!columns.includes(required)) {
      throw new ReceiptError('schema_mismatch', 'The message table is missing ' + required + '.');
    }
  }
  // Invalid values collapse to fixed tags, so no raw metadata can leave SQLite.
  const sql = 'SELECT id AS id, session_id AS sessionId, time_created AS createdAt, '
    + "json_extract(data, '$.role') AS role, json_extract(data, '$.parentID') AS parentId, "
    + "json_extract(data, '$.providerID') AS providerId, json_extract(data, '$.modelID') AS modelId, "
    + "CASE WHEN json_type(data, '$.time.completed') IS NULL THEN NULL "
    + "WHEN json_type(data, '$.time.completed') IN ('integer', 'real') THEN json_extract(data, '$.time.completed') "
    + "ELSE 'malformed' END AS completedAt, "
    + "CASE WHEN json_type(data, '$.tokens.output') IS NULL THEN NULL "
    + "WHEN json_type(data, '$.tokens.output') = 'integer' THEN json_extract(data, '$.tokens.output') "
    + "ELSE 'malformed' END AS outputTokens, "
    + "CASE WHEN json_type(data, '$.finish') IS NULL THEN NULL "
    + "WHEN json_extract(data, '$.finish') = 'stop' THEN 'stop' "
    + "WHEN json_extract(data, '$.finish') = 'tool-calls' THEN 'tool-calls' "
    + "ELSE 'unknown' END AS finish, "
    + "CASE WHEN json_type(data, '$.error') IS NULL THEN 0 ELSE 1 END AS hasError "
    + 'FROM message WHERE session_id = ?';
  return { table: 'message', sql };
}

/**
 * Read only allowlisted metadata rows for the exact native session.
 *
 * @param {DatabaseSync} db An OpenCode database opened read-only.
 * @param {string} nativeSessionId The exact `ses_…` session captured from this run.
 * @returns {object[]} Rows with `sessionId, id, role, parentId, providerId, modelId, createdAt, completedAt, outputTokens, finish, hasError`.
 */
export function projectReceiptRows(db, nativeSessionId) {
  if (!nativeSessionId || !nativeSessionPattern.test(nativeSessionId)) {
    throw new ReceiptError('missing_native_session_id', 'No exact OpenCode session ID was captured for this run.');
  }
  const { sql } = projectReceiptQuery(db);
  try { return db.prepare(sql).all(nativeSessionId); }
  catch (error) {
    if (/malformed JSON/i.test(error?.message ?? '')) {
      throw new ReceiptError('schema_mismatch', 'The message data column is not valid JSON.');
    }
    throw error;
  }
}

/**
 * Normalize a stored timestamp to epoch milliseconds. OpenCode has used both
 * seconds and milliseconds, so the magnitude decides; an unparseable value is
 * returned as undefined rather than guessed.
 */
export function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 1e14) return value / 1000; // microseconds
    if (value > 1e12) return value; // milliseconds
    if (value > 1e9) return value * 1000; // seconds
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const number = Number(value);
    if (Number.isFinite(number)) return toEpochMs(number);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Normalize a projected timestamp, rejecting sentinels and non-finite values. */
function finiteEpochMs(value) {
  const normalized = toEpochMs(value);
  return normalized !== undefined && Number.isFinite(normalized) ? normalized : undefined;
}

/**
 * Verify the run-bound native evidence.
 *
 * Identity is the exact session plus one specific user parent shared by the
 * assistant rows, all from the same session. The parent timestamp is an extra
 * bound inside the current run interval, never the sole identity. Every
 * assistant row must carry the exact provider/model and no error. The assistant
 * chain must end in exactly one completed `stop` with positive integer output;
 * every other assistant row must be a completed `tool-calls` that starts and
 * finishes strictly before that terminal start. Rows may arrive in any order.
 * Timestamps may be seconds or milliseconds and must satisfy
 * parent <= creation <= completion inside the bounded interval. The caller must
 * have proven native child termination first.
 *
 * @param {{ rows: object[], nativeSessionId: string, runInterval: { start: number, end: number },
 *   shutdownConfirmed: boolean, provider?: string, model?: string, toleranceMs?: number }} input
 * @returns {{ assistants: number, linkedUserMessages: number, userParents: number, observedOutput: number, provider: string, model: string, pass: true }}
 * @throws {ReceiptError} with a stable condition code
 */
export function verifyReceiptRows({ rows, nativeSessionId, runInterval, shutdownConfirmed,
  provider: expectedProvider = opencodeSubqIdentity.provider, model: expectedModel = opencodeSubqIdentity.model,
  toleranceMs = 60_000 }) {
  const interval = receiptInterval({ shutdownConfirmed, nativeSessionId, runInterval, toleranceMs });
  const { assistants, byId } = receiptSessionRows(rows, nativeSessionId);
  verifyReceiptParents({ assistants, byId, interval, expectedProvider, expectedModel });
  const messages = assistants.map(row => receiptMessage(row, byId.get(row.parentId), interval));
  verifyReceiptStop(messages);
  return { assistants: assistants.length, linkedUserMessages: assistants.length, userParents: 1,
    observedOutput: messages.filter(message => message.output > 0).length,
    provider: expectedProvider, model: expectedModel, pass: true };
}

function receiptInterval({ shutdownConfirmed, nativeSessionId, runInterval, toleranceMs }) {
  if (!shutdownConfirmed) {
    throw new ReceiptError('unproven_shutdown', 'Native child termination was not confirmed before the receipt read.');
  }
  if (!nativeSessionId || !nativeSessionPattern.test(nativeSessionId)) {
    throw new ReceiptError('missing_native_session_id', 'No exact OpenCode session ID was captured for this run.');
  }
  const { start, end } = runInterval ?? {};
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new ReceiptError('missing_run_interval', 'The current Jenzi run interval was not captured.');
  }
  return { lower: start - toleranceMs, upper: end + toleranceMs };
}

function receiptSessionRows(rows, nativeSessionId) {
  const sessionRows = rows.filter(row => row.sessionId === nativeSessionId);
  const byId = new Map();
  for (const row of sessionRows) {
    if (typeof row.id !== 'string' || !row.id || byId.has(row.id)) {
      throw new ReceiptError('duplicate_message_id', 'The native session repeats or omits a message ID.');
    }
    if (row.hasError !== 0) {
      throw new ReceiptError('message_error', 'A message row records an error; the receipt is not clean.');
    }
    byId.set(row.id, row);
  }
  const assistants = sessionRows.filter(row => row.role === 'assistant');
  if (!assistants.length) throw new ReceiptError('zero_assistant_rows', 'No assistant message rows in the exact native session.');
  return { assistants, byId };
}

function verifyReceiptParents({ assistants, byId, interval, expectedProvider, expectedModel }) {
  const users = [...byId.values()].filter(row => row.role === 'user');
  const parents = new Set();
  for (const row of assistants) {
    const parent = byId.get(row.parentId);
    if (parent?.role !== 'user') {
      throw new ReceiptError('unlinked_parent', 'An assistant row has no user parent in the exact native session.');
    }
    parents.add(parent.id);
    const at = toEpochMs(parent.createdAt);
    if (at === undefined || !inReceiptInterval(at, interval)) {
      throw new ReceiptError('parent_outside_run_interval', 'The user parent is outside the current run interval.');
    }
    if (row.providerId !== expectedProvider || row.modelId !== expectedModel) {
      throw new ReceiptError('model_identity_mismatch', 'The receipt provider or model differs from the reviewed selection.');
    }
  }
  if (users.length !== 1 || parents.size !== 1) {
    throw new ReceiptError('ambiguous_user_parent', 'Expected one user parent, found ' + parents.size + '.');
  }
}

function inReceiptInterval(time, interval) {
  return time >= interval.lower && time <= interval.upper;
}

function receiptTimes(row, parent, interval) {
  const created = finiteEpochMs(row.createdAt);
  const parentAt = finiteEpochMs(parent.createdAt);
  if (created === undefined || parentAt === undefined || created < parentAt) {
    throw new ReceiptError('invalid_message_time', 'An assistant row has an unparseable or reversed creation time.');
  }
  if (row.completedAt === null || row.completedAt === undefined) {
    throw new ReceiptError('incomplete_message', 'An assistant row has no completion timestamp.');
  }
  const completed = finiteEpochMs(row.completedAt);
  if (completed === undefined || completed < created) {
    throw new ReceiptError('invalid_message_time', 'An assistant row has a malformed or reversed completion timestamp.');
  }
  if (!inReceiptInterval(created, interval) || !inReceiptInterval(completed, interval)) {
    throw new ReceiptError('message_outside_run_interval', 'An assistant message is outside the current run interval.');
  }
  return { created, completed };
}

function receiptMessage(row, parent, interval) {
  const times = receiptTimes(row, parent, interval);
  if (row.finish !== 'stop' && row.finish !== 'tool-calls') {
    throw new ReceiptError('incomplete_message', 'An assistant row has no recognized completion state.');
  }
  if (!Number.isInteger(row.outputTokens) || row.outputTokens < 0) {
    throw new ReceiptError('invalid_output_tokens', 'An assistant row has malformed output token metadata.');
  }
  return { ...times, finish: row.finish, output: row.outputTokens };
}

function verifyReceiptStop(messages) {
  const stops = messages.filter(message => message.finish === 'stop');
  if (!stops.length) throw new ReceiptError('missing_terminal_stop', 'No completed assistant stop was recorded.');
  if (stops.length > 1) throw new ReceiptError('ambiguous_terminal_stop', 'More than one assistant stop was recorded.');
  const [stop] = stops;
  for (const message of messages) {
    if (message === stop) continue;
    if (message.created >= stop.created) {
      throw new ReceiptError('work_after_terminal', 'A tool call starts at or after the terminal stop.');
    }
    if (message.completed >= stop.created) {
      throw new ReceiptError('work_after_terminal', 'A tool call reaches or extends beyond the terminal stop start.');
    }
  }
  if (stop.output <= 0) throw new ReceiptError('zero_positive_output', 'No assistant row has positive output tokens.');
}

/**
 * Find the single OpenCode database under the launcher-owned data root.
 * A host default path is never considered, and an ambiguous root fails closed.
 */
export function findReceiptDatabase(dataRoot) {
  if (!dataRoot) throw new ReceiptError('missing_isolated_db', 'No isolated OpenCode data root was provided.');
  let root;
  try { root = realpathSync(dataRoot); }
  catch { throw new ReceiptError('missing_isolated_db', 'The isolated OpenCode data root does not exist.'); }
  const found = new Set();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!isDatabaseEntry(entry)) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    const resolved = resolveReceiptPath(path, 'An OpenCode database disappeared during the receipt lookup.');
    assertReceiptPath(root, resolved);
    found.add(resolved);
  }
  if (!found.size) throw new ReceiptError('missing_isolated_db', 'No OpenCode database exists in the isolated data root.');
  if (found.size > 1) throw new ReceiptError('schema_mismatch', 'More than one OpenCode database exists in the isolated data root.');
  return [...found][0];
}

function isDatabaseEntry(entry) {
  return entry.isFile() && /\.(?:db|sqlite|sqlite3)$/i.test(entry.name) && !/-(?:wal|shm)$/i.test(entry.name);
}

function resolveReceiptPath(path, failure) {
  try { return realpathSync(path); }
  catch { throw new ReceiptError('missing_isolated_db', failure); }
}

function assertReceiptPath(root, target) {
  if (!pathContains({ root, target }, { separator: sep, caseSensitive: true })) {
    throw new ReceiptError('db_path_outside_profile', 'An OpenCode database resolves outside the isolated data root.');
  }
}

/** Resolve an explicitly named database and require it to stay inside the data root. */
export function containedReceiptDatabase({ dataRoot, dbPath }) {
  const root = resolveReceiptPath(dataRoot, 'The isolated OpenCode data root does not exist.');
  const target = resolveReceiptPath(dbPath, 'The named OpenCode database does not exist.');
  assertReceiptPath(root, target);
  return target;
}

/**
 * Read the native receipt from the trusted disposable database.
 * The database is opened read-only, WAL-visible (no `immutable`), and closed
 * before returning. Only counts and identities are returned.
 *
 * @param {{ dataRoot: string, dbPath?: string, nativeSessionId: string,
 *   runInterval: { start: number, end: number }, shutdownConfirmed: boolean }} input
 * @returns {{ assistants: number, linkedUserMessages: number, userParents: number, observedOutput: number, provider: string, model: string, pass: true }}
 */
export function readOpenCodeReceipt({ dataRoot, dbPath, nativeSessionId, runInterval, shutdownConfirmed }) {
  const database = dbPath ? containedReceiptDatabase({ dataRoot, dbPath }) : findReceiptDatabase(dataRoot);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;');
    return verifyReceiptRows({ rows: projectReceiptRows(db, nativeSessionId), nativeSessionId, runInterval, shutdownConfirmed });
  } finally { db.close(); }
}

/**
 * Capture the exact native session ID from the run's own event stream.
 * Only a full `ses_…` value in an explicit session field counts; no ID is
 * inferred from a model, run or suffix.
 */
export function sessionIdFromEvents(events = []) {
  const found = new Set(events.flatMap(eventSessionIds));
  if (found.size > 1) throw new ReceiptError('conflicting_session_events', 'The receipt events disagree on the native session.');
  return [...found][0];
}

function eventSessionIds(event) {
  const data = event?.data ?? event;
  if (!data || typeof data !== 'object') return [];
  return ['sessionId', 'session_id', 'sessionID', 'sessionRef', 'session_ref']
    .map(key => typeof data[key] === 'string' ? data[key].trim() : '')
    .filter(id => nativeSessionPattern.test(id));
}

/**
 * Read the session ID the app itself bound to this exact conversation.
 * This is positive stored evidence, not a guess from the newest row. An
 * ambiguous store returns undefined.
 */
export async function boundSessionId({ profile, conversationId }) {
  const matches = await readBoundSessionIds({ profile, conversationId });
  return matches.length === 1 ? matches[0] : undefined;
}

async function readBoundSessionIds({ profile, conversationId }) {
  if (!profile || !conversationId) return [];
  const raw = await readFile(join(profile, 'agent', 'agent-sessions.json'), 'utf8').catch(error => {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!raw) return [];
  let rows;
  try { rows = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row?.conversationId === conversationId
    && typeof row.sessionId === 'string' && nativeSessionPattern.test(row.sessionId)).map(row => row.sessionId);
}

export async function resolveReceiptSession({ profile, conversationId, events }) {
  const event = sessionIdFromEvents(events);
  const matches = await readBoundSessionIds({ profile, conversationId });
  if (matches.length > 1) throw new ReceiptError('ambiguous_session_binding', 'The conversation has multiple native session bindings.');
  const [bound] = matches;
  if (event && bound && event !== bound) {
    throw new ReceiptError('session_binding_mismatch', 'The event and stored binding disagree on the native session.');
  }
  return event ?? bound;
}
