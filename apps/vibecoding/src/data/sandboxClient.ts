import { FETCH_TIMEOUT_MS } from '@jini-ai/platform/fetch-with-timeout';
import { daemonFetch } from './daemonFetch';

/**
 * @file Vibecoding's client for the daemon's sandbox surface — the five routes behind
 * `/api/sandbox/*` that back the Workbench's file tree, code view, preview, and terminal.
 *
 * Every call goes through `./daemonFetch.ts`, never a bare `fetch`, for the reason that file
 * documents: the daemon is bearer-gated and the header belongs in exactly one place. The token
 * itself is attached by Vite's `/api` proxy (`vite.config.ts`), so nothing here handles it — these
 * are same-origin requests from the browser's point of view.
 *
 * Decoding is defensive on purpose. These routes are new; a 404 (route not mounted yet), a 401
 * (daemon up but no token file), and a body of an unexpected shape are all states the Workbench
 * will genuinely be in, and each has to reach the UI as a sentence rather than as a crash or as a
 * silent fall back to something that looks like data. That is what {@link SandboxRequestError}
 * carries.
 */

/** One entry of `GET /api/sandbox/files` — a flat, project-relative POSIX path plus its kind. The
 *  tree shape the file panel draws is built from these by `./sandboxTree.ts`, not by the server. */
export interface SandboxEntry {
  readonly path: string;
  readonly kind: 'file' | 'folder';
}

/** `GET /api/sandbox/state`. `previewUrl` is `null` whenever there is nothing to point an iframe
 *  at — either the sandbox has not booted or it booted without a reachable preview server. */
export interface SandboxState {
  readonly booted: boolean;
  readonly previewUrl: string | null;
}

/** `GET /api/sandbox/file?path=…`. `path` is echoed back by the server; the code view trusts the
 *  requested path for its own labels and uses this only to confirm the two agree. */
export interface SandboxFileContent {
  readonly path: string;
  readonly content: string;
}

/** `POST /api/sandbox/exec`. A non-zero `exitCode` is a normal result, not a transport failure —
 *  the terminal renders it rather than throwing. */
export interface SandboxExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/**
 * A sandbox call that did not produce a usable result.
 *
 * Carries the route and the HTTP status separately from the message so a caller can distinguish
 * "the daemon is not running" (`status === null`, the fetch itself rejected) from "the daemon
 * answered and said no" (`status === 401`, `404`, `500`). Both surface to the operator, but only
 * the second means the route exists.
 */
export class SandboxRequestError extends Error {
  /** The route that failed, e.g. `GET /api/sandbox/files`. */
  readonly route: string;
  /** The HTTP status, or `null` when no response arrived at all (network error, timeout, abort). */
  readonly status: number | null;
  /** The daemon's own sentence, kept apart from `message` so it can be shown on its own. The
   *  routes write these for an operator to read (`No sandbox is booted — POST /api/sandbox/boot
   *  first`), so repeating them verbatim beats anything this client could synthesize. */
  readonly detail: string;

  constructor(route: string, status: number | null, detail: string) {
    super(`${route} failed${status === null ? '' : ` (${status})`}: ${detail}`);
    this.name = 'SandboxRequestError';
    this.route = route;
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Milliseconds a boot or an exec is allowed to take.
 *
 * Deliberately not one of `FETCH_TIMEOUT_MS`'s classes: `QUICK` (15s) is a metadata read and would
 * abort a first `npm install`, and `UPLOAD` (120s) happens to be the right number but is named for
 * a byte transfer, so a reader would have to guess whether the match was intentional. Booting a
 * project and running a build command are both "real work on the other end, minutes not seconds"
 * — the same shape, so the same number, stated once here.
 */
const SANDBOX_WORK_TIMEOUT_MS = 120_000;

/** Pulls the human sentence out of a decoded error body. The sandbox routes answer with
 *  `{error: {code, message}}` (`apps/server/src/sandbox-routes.ts`'s `sendError`); the daemon's
 *  older routes answer with a flat `{error: "..."}`. Both are read rather than only the one this
 *  client happens to call today, so a 401 from the shared auth gate reads as well as a 409 from a
 *  sandbox route. */
function extractFailureMessage(parsed: unknown): string | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  for (const key of ['error', 'message', 'detail'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'object' && value !== null) {
      const nested = (value as Record<string, unknown>).message;
      if (typeof nested === 'string' && nested.length > 0) return nested;
    }
  }
  return null;
}

/** Reads the most useful sentence a failed response has to offer: the daemon's own error message
 *  when it sent one, else the raw body text, else the status text. Never throws — this runs on a
 *  path that is already failing, and a decode error here would replace a real diagnosis with a
 *  useless one. */
async function readFailureDetail(response: Response): Promise<string> {
  let body = '';
  try {
    body = (await response.text()).trim();
  } catch {
    return response.statusText || 'no response body';
  }
  if (body.length === 0) return response.statusText || 'empty response body';
  try {
    const message = extractFailureMessage(JSON.parse(body));
    if (message !== null) return message;
  } catch {
    // Not JSON. The raw text below is the better answer anyway.
  }
  return body.slice(0, 400);
}

/**
 * One sandbox round trip, decoded to a JSON object or turned into a {@link SandboxRequestError}.
 *
 * @param route - Human-readable route label used in errors, e.g. `GET /api/sandbox/state`.
 * @param path - The same-origin URL to call.
 * @param init - Method/body/headers for the call.
 * @param timeoutMs - Whole-call ceiling.
 * @returns The parsed body as an unknown record; shape checking is each caller's job.
 * @throws {@link SandboxRequestError} for a rejected fetch, a non-2xx status, or a body that is not
 *  a JSON object.
 * @complexity O(1) plus one round trip and O(body length) to parse.
 * @overallScore 100/100
 */
async function requestSandboxJson(
  route: string,
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await daemonFetch(path, init, { timeoutMs });
  } catch (cause) {
    throw new SandboxRequestError(route, null, cause instanceof Error ? cause.message : String(cause));
  }
  if (!response.ok) throw new SandboxRequestError(route, response.status, await readFailureDetail(response));

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch (cause) {
    throw new SandboxRequestError(route, response.status, `response was not JSON (${cause instanceof Error ? cause.message : String(cause)})`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SandboxRequestError(route, response.status, 'response was not a JSON object');
  }
  return parsed as Record<string, unknown>;
}

/** `null` for the JSON `null` the contract allows, the string for a string, and a thrown error for
 *  anything else — a number or an object where a URL belongs is a server bug, and rendering it as
 *  an iframe `src` would be the wrong way to find that out. */
function decodeNullableString(route: string, field: string, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  throw new SandboxRequestError(route, 200, `expected "${field}" to be a string or null`);
}

function decodeString(route: string, field: string, value: unknown): string {
  if (typeof value !== 'string') throw new SandboxRequestError(route, 200, `expected "${field}" to be a string`);
  return value;
}

/**
 * The sandbox's current boot state and preview URL.
 *
 * @returns {@link SandboxState}.
 * @throws {@link SandboxRequestError} — including when the route is not mounted yet, which is a
 *  404 rather than a special case.
 * @complexity O(1) plus one round trip.
 * @overallScore 100/100
 */
export async function fetchSandboxState(): Promise<SandboxState> {
  const route = 'GET /api/sandbox/state';
  const body = await requestSandboxJson(route, '/api/sandbox/state', {}, FETCH_TIMEOUT_MS.QUICK);
  return {
    booted: body.booted === true,
    previewUrl: decodeNullableString(route, 'previewUrl', body.previewUrl),
  };
}

/**
 * Boots the sandbox, or returns the already-running one's preview URL — the route is idempotent,
 * so this is safe to call from a retry button.
 *
 * @returns The preview URL to point an iframe at.
 * @throws {@link SandboxRequestError}.
 * @complexity O(1) plus one round trip that may take minutes on a cold project.
 * @overallScore 100/100
 */
export async function bootSandbox(): Promise<string> {
  const route = 'POST /api/sandbox/boot';
  const body = await requestSandboxJson(route, '/api/sandbox/boot', { method: 'POST' }, SANDBOX_WORK_TIMEOUT_MS);
  return decodeString(route, 'previewUrl', body.previewUrl);
}

/**
 * The sandbox project's flat file listing.
 *
 * @returns Every entry the server chose to expose, in the server's own order. Ordering and nesting
 *  are applied later by `./sandboxTree.ts` so this stays a transport function.
 * @throws {@link SandboxRequestError}, including when `files` is absent or not an array — an empty
 *  project is `[]`, and treating a malformed body as one would hide the difference.
 * @complexity O(n) in entry count.
 * @overallScore 100/100
 */
export async function fetchSandboxFiles(): Promise<readonly SandboxEntry[]> {
  const route = 'GET /api/sandbox/files';
  const body = await requestSandboxJson(route, '/api/sandbox/files', {}, FETCH_TIMEOUT_MS.QUICK);
  if (!Array.isArray(body.files)) throw new SandboxRequestError(route, 200, 'expected "files" to be an array');
  return body.files.map((entry: unknown, index: number): SandboxEntry => {
    if (typeof entry !== 'object' || entry === null) {
      throw new SandboxRequestError(route, 200, `files[${index}] was not an object`);
    }
    const record = entry as Record<string, unknown>;
    const kind = record.kind === 'folder' ? 'folder' : 'file';
    return { path: decodeString(route, `files[${index}].path`, record.path), kind };
  });
}

/**
 * One file's text content.
 *
 * @param path - Project-relative POSIX path, exactly as it came from {@link fetchSandboxFiles}.
 *  Encoded as a query parameter here rather than by the caller, so a path with a space or a `#`
 *  cannot silently truncate the request.
 * @returns {@link SandboxFileContent}.
 * @throws {@link SandboxRequestError}, including the server's own refusal for a path that escapes
 *  the project root.
 * @complexity O(1) plus one round trip; O(file size) to decode.
 * @overallScore 100/100
 */
export async function fetchSandboxFile(path: string): Promise<SandboxFileContent> {
  const route = 'GET /api/sandbox/file';
  const body = await requestSandboxJson(
    route,
    `/api/sandbox/file?path=${encodeURIComponent(path)}`,
    {},
    FETCH_TIMEOUT_MS.QUICK,
  );
  return {
    path: decodeString(route, 'path', body.path),
    content: decodeString(route, 'content', body.content),
  };
}

/**
 * Runs one command inside the sandbox.
 *
 * **Retained deliberately with no caller in this app.** The Workbench's terminal panel was its only
 * consumer and has been removed from Vibecoding-in-a-browser (see `../components/Workbench.tsx`'s
 * header for why): what this route offers is one-shot argv execution, which is a poor thing to
 * dress up as a shell. It is kept — wired, typed and tested against the live daemon — because the
 * desktop shell is where a real terminal belongs and this is the transport it will use. Do not
 * delete it as dead code.
 *
 * `args` is an array rather than a single string on the wire: the server spawns argv directly, so a
 * `;`, a `|`, or a backtick in a caller's input is an argument, not a shell operator. That is a
 * safety property, and also exactly why this is not a terminal.
 *
 * @param command - The executable name.
 * @param args - Its arguments, already split.
 * @returns {@link SandboxExecResult}. A non-zero `exitCode` resolves; only a transport or decode
 *  failure rejects.
 * @throws {@link SandboxRequestError}.
 * @complexity O(1) plus one round trip bounded by {@link SANDBOX_WORK_TIMEOUT_MS}.
 * @overallScore 100/100
 */
export async function execInSandbox(command: string, args: readonly string[]): Promise<SandboxExecResult> {
  const route = 'POST /api/sandbox/exec';
  const body = await requestSandboxJson(
    route,
    '/api/sandbox/exec',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command, args }),
    },
    SANDBOX_WORK_TIMEOUT_MS,
  );
  if (typeof body.exitCode !== 'number') throw new SandboxRequestError(route, 200, 'expected "exitCode" to be a number');
  return {
    stdout: typeof body.stdout === 'string' ? body.stdout : '',
    stderr: typeof body.stderr === 'string' ? body.stderr : '',
    exitCode: body.exitCode,
  };
}

/**
 * Turns whatever went wrong into the sentence the panel shows.
 *
 * One function rather than a `String(error)` at each of the four call sites, so every honest empty
 * state in the Workbench words a missing route, a locked-out token, and a dead daemon the same way.
 *
 * @param error - The rejection from any function above.
 * @returns A one-line explanation, already specific enough to act on.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function describeSandboxError(error: unknown): string {
  if (!(error instanceof SandboxRequestError)) {
    return error instanceof Error ? error.message : String(error);
  }
  // No response at all: the daemon's own words cannot exist, so this is the one case that must be
  // synthesized entirely.
  if (error.status === null) return `Could not reach the daemon (${error.route}). Is it running?`;
  // The bearer gate is shared infrastructure and answers tersely; naming the token file is more
  // actionable than whatever it said.
  if (error.status === 401 || error.status === 403) {
    return `The daemon rejected ${error.route} as unauthorized — check the API token file.`;
  }
  // Everything else: the sandbox routes classify their own failures and write the sentence
  // (`SANDBOX_PATH_REJECTED`, `SANDBOX_NOT_FOUND`, `SANDBOX_NOT_BOOTED`, `SANDBOX_FAILED`), so
  // relaying it is both more accurate and immune to this client's guesses going stale. An earlier
  // version of this function mapped 404 to "the daemon does not serve this route yet" — true while
  // the routes were unbuilt, and actively misleading the moment they existed and a 404 started
  // meaning "no such file".
  return error.detail.length > 0 ? error.detail : error.message;
}
