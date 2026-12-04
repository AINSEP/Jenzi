/**
 * @module vibecoding-target
 *
 * Which URL the shell window loads, and the origin consequences of that choice.
 *
 * This is the file where the desktop app's security posture is actually decided, because of one
 * property of Vibecoding that is easy to miss: **Vibecoding never builds an absolute daemon URL.** Every
 * call it makes is a same-origin relative path — `fetchWithTimeout('/api/runs', ...)` and
 * `fetch('/api/runs/:id/events')` in `apps/vibecoding/src/data/daemonFetch.ts:76,95`, whose own module
 * doc states there is deliberately no base URL because "all seven routes are same-origin through
 * Vite's `/api` proxy". Two consequences follow, and neither is negotiable:
 *
 * - **`file://` is not an option.** A relative `/api/runs` against a `file://` page resolves to a
 *   local path, not the daemon. A shell that loads built assets off disk has a working window and a
 *   dead application, and nothing in Vibecoding would need to be wrong for that to happen.
 * - **Whatever origin serves Vibecoding must also serve `/api`.** Not "may" — must, or every request
 *   is cross-origin and meets http-kit's origin guard.
 *
 * Vite's dev server is already exactly that: it serves Vibecoding on :5273 and proxies `/api` to the
 * daemon (`apps/vibecoding/vite.config.ts:20`), and `http://localhost:5273` + `http://127.0.0.1:5273`
 * are already the daemon's entire allow-list (`apps/server/src/security.ts:78-81`). So in dev the
 * shell should point at that origin and change nothing about the daemon's trust configuration — the
 * window becomes a second client of an origin that is already trusted, rather than a new one that
 * has to be trusted. That is also precisely what makes web and desktop testable in parallel: both
 * are viewing the same origin, and neither owns it.
 *
 * The packaged path — the shell serving Vibecoding's built `dist` from its own loopback origin with an
 * `/api` proxy that injects the bearer token — is designed in `19-desktop-app-design.md` §5 and is
 * **not built here**. {@link spawnedDaemonOriginEnv} is its one already-implemented half.
 */

/** Vibecoding's Vite dev server, under both loopback spellings a developer might type. */
const VIBECODING_DEV_ORIGINS: readonly string[] = Object.freeze([
  'http://localhost:5273',
  'http://127.0.0.1:5273',
]);

/** The default target. `localhost` rather than `127.0.0.1` only because it is what `vite` prints. */
const DEFAULT_VIBECODING_URL = 'http://localhost:5273';

/** Short, for the same reason as the daemon probe: this runs before anything is on screen. */
const DEFAULT_PROBE_TIMEOUT_MS = 1_500;

export interface VibecodingTarget {
  /** The URL the window loads. */
  readonly url: string;
  /** Its origin, used to lock navigation and to grant a spawned daemon exactly this much. */
  readonly origin: string;
}

/**
 * Resolves where Vibecoding is being served from.
 *
 * `JENZI_VIBECODING_URL` exists for the case the plan's parallel-testing requirement actually creates:
 * Vite's `strictPort: false` (`apps/vibecoding/vite.config.ts:9`) means a second Vibecoding lands on 5274,
 * and a shell with a hardcoded 5273 would silently attach to the *first* developer's dev server.
 * An explicit override is the only honest fix — the port is not discoverable from outside Vite.
 * The former `JENZI_STUDIO_URL` remains a fallback for existing launch configurations.
 *
 * @param options - `env` defaults to `process.env`.
 * @returns The target URL and its origin.
 * @throws If `JENZI_VIBECODING_URL` is set but unparseable. A malformed override is a configuration
 *  mistake worth failing on, not something to quietly replace with the default the operator was
 *  explicitly trying to escape.
 */
export function resolveVibecodingTarget(options: { readonly env?: NodeJS.ProcessEnv } = {}): VibecodingTarget {
  const env = options.env ?? process.env;
  const configured = (env.JENZI_VIBECODING_URL ?? env.JENZI_STUDIO_URL ?? '').trim();
  const raw = configured.length > 0 ? configured : DEFAULT_VIBECODING_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`JENZI_VIBECODING_URL is not a valid URL: ${raw}`);
  }
  return { url: parsed.toString(), origin: parsed.origin };
}

/** Query key/value the shell stamps onto the URL it loads, read by {@link markAsDesktopShell}. */
const DESKTOP_SHELL_QUERY_KEY = 'shell';
const DESKTOP_SHELL_QUERY_VALUE = 'desktop';

/**
 * Adds the desktop-shell marker to a Vibecoding URL.
 *
 * A query param, not a preload-injected flag or IPC bridge: this module's sibling `main.ts` already
 * commits to shipping neither ("no preload and no `ipcMain` handlers... a bridge would be a hole
 * with nothing behind it"), and a query param needs neither — it rides on the URL this shell already
 * builds and loads for itself. It also costs Vibecoding nothing to read: `apps/vibecoding/src/
 * desktopShell.ts` checks `location.search` once at module load, no bridge to wire up on either
 * side.
 *
 * It is inert everywhere else Vibecoding is served. A browser tab hitting `:5273` directly never sets
 * it, so the traffic-light inset it gates (`app.css`'s `.app--desktop .topbar`) never applies
 * there, and Vibecoding's SPA has no router or history logic that could trip over an unrecognized
 * search param.
 *
 * @param input - `url`, the URL about to be loaded (its own query, if any, is preserved).
 * @returns `url` with the marker query param set.
 */
export function markAsDesktopShell(input: { readonly url: string }): string {
  const marked = new URL(input.url);
  marked.searchParams.set(DESKTOP_SHELL_QUERY_KEY, DESKTOP_SHELL_QUERY_VALUE);
  return marked.toString();
}

/**
 * Whether Vibecoding is actually being served at `url`.
 *
 * Checked before the window is pointed at it so the failure is a page that explains itself
 * ({@link renderVibecodingUnreachablePage}) rather than Chromium's `ERR_CONNECTION_REFUSED`, which tells
 * a developer nothing about which of the two dev servers they forgot to start.
 *
 * @param input - `url` to probe.
 * @param options - `timeoutMs` defaults to {@link DEFAULT_PROBE_TIMEOUT_MS}.
 * @returns `true` on any response at all — including a 404. The question is whether something is
 *  listening and serving HTTP, not whether that exact path exists.
 */
export async function probeVibecoding(
  input: { readonly url: string },
  options: { readonly timeoutMs?: number } = {},
): Promise<boolean> {
  try {
    await fetch(input.url, { signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS) });
    return true;
  } catch {
    return false;
  }
}

/**
 * The `JINI_ALLOWED_ORIGINS` value to hand a daemon **this shell is about to spawn**.
 *
 * This is the whole answer to "does the origin allow-list need a desktop entry", and the shape of
 * the answer matters more than its content: the grant is made **at spawn time, into the environment
 * of a child this process owns**, never by editing `apps/server`'s allow-list. `apps/server`'s
 * `applyOriginAllowList` honours an operator-supplied value outright and only defaults when the var
 * is unset (`security.ts:434-438`), so a spawned daemon takes this list and a daemon the shell
 * merely *attached to* is not touched at all. A shell can therefore never widen trust on a daemon
 * someone else is using — which is exactly the property that makes the parallel web/desktop flow
 * safe rather than merely convenient.
 *
 * The union rather than the shell's origin alone: replacing the list would revoke Vibecoding-on-:5273's
 * access, breaking the browser flow the moment the desktop app is launched.
 *
 * @param input - `origin`, the origin the shell serves Vibecoding from.
 * @returns The comma-separated allow-list.
 */
export function spawnedDaemonOriginEnv(input: { readonly origin: string }): string {
  const origins = VIBECODING_DEV_ORIGINS.includes(input.origin)
    ? VIBECODING_DEV_ORIGINS
    : [...VIBECODING_DEV_ORIGINS, input.origin];
  return origins.join(',');
}

/**
 * The page shown when Vibecoding is not being served.
 *
 * A real page rather than a dialog because the window is already open by then, and because the
 * remedy is a command the developer needs to be able to read and copy. Loaded as a `data:` URL, so
 * it needs no static file and no second origin — and it carries no script, which is what keeps a
 * `data:` page harmless here.
 *
 * @param input - `url` that was probed, and the `daemonUrl` already resolved (so the page can
 *  report the half that *did* work, which is usually the surprising part).
 * @returns A complete HTML document.
 */
export function renderVibecodingUnreachablePage(input: {
  readonly url: string;
  readonly daemonUrl: string;
}): string {
  const escape = (value: string): string =>
    value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
  return `<!doctype html>
<meta charset="utf-8">
<title>Jenzi — Vibecoding not running</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 15px/1.6 ui-sans-serif, system-ui, sans-serif; margin: 0; padding: 3rem 2.5rem; max-width: 46rem; }
  h1 { font-size: 1.35rem; margin: 0 0 .75rem; }
  p { margin: 0 0 1rem; }
  code, pre { font-family: ui-monospace, SFMono-Regular, monospace; font-size: .9em; }
  pre { background: color-mix(in srgb, currentColor 8%, transparent); padding: .8rem 1rem; border-radius: 6px; overflow-x: auto; }
  .ok { opacity: .7; }
</style>
<h1>Vibecoding is not being served</h1>
<p>The desktop shell is up and the daemon is up. Nothing is listening at
<code>${escape(input.url)}</code>, which is where Vibecoding should be.</p>
<p>Start it, then reopen this window:</p>
<pre>pnpm --filter @jenzi/vibecoding dev</pre>
<p class="ok">Daemon: <code>${escape(input.daemonUrl)}</code> — reachable.</p>
<p class="ok">If Vibecoding is running on another port (Vite falls back past 5273 when it is taken),
relaunch the shell with <code>JENZI_VIBECODING_URL=http://localhost:&lt;port&gt;</code>.</p>
`;
}
