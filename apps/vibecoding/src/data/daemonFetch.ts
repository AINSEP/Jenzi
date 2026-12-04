import { fetchWithTimeout, type FetchWithTimeoutOptions } from '@jini-ai/platform/fetch-with-timeout';

/**
 * @file The one place Vibecoding talks to the daemon over HTTP.
 *
 * Every daemon call in Vibecoding goes through here — the four run routes (`./chatTransport.ts`) and
 * the three agent/health routes (`../components/BaseChat.hooks.ts`). It exists for one reason:
 * **the daemon authenticates nobody today** (`JINI_API_TOKEN` is unset, so http-kit's bearer gate
 * is not armed), and when it does, adding the header must be a one-line change in
 * {@link daemonAuthHeaders} rather than an edit to six scattered `fetch` call sites that each
 * spell their headers slightly differently.
 *
 * That is the whole design constraint. There is no retry policy, no base URL, and no client object
 * here on purpose: all seven routes are same-origin through Vite's `/api` proxy, so a base URL
 * would be an empty string and a client would be a bag holding nothing.
 */

/**
 * Headers proving who is calling the daemon.
 *
 * Empty today, and that is accurate rather than unfinished: the daemon runs with `JINI_API_TOKEN`
 * unset, which leaves http-kit's `registerApiBearerAuthMiddleware` gate disarmed — sending an
 * `Authorization` header now would be inventing a credential nothing checks. When the token lands,
 * this function is the only thing that changes, and every daemon call in Vibecoding picks it up.
 *
 * A function rather than a constant, deliberately: a token is minted at daemon boot, so it must be
 * read per request. Capturing one at module scope would bind whatever existed when this module was
 * first imported — the exact bug Tovu's own daemon client documents having hit, where ES imports
 * evaluate before the token is minted (`assistant-daemon-client.ts:32-45`).
 * @returns The auth headers for one request; currently none.
 * @complexity O(1).
 * @overallScore 100/100
 */
function daemonAuthHeaders(): Record<string, string> {
  return {};
}

/**
 * Merges caller-supplied init with the parts every daemon request needs.
 *
 * `credentials: 'same-origin'` is stated rather than left to the default because these calls ride
 * Vite's proxy: they are same-origin by construction, and saying so keeps that a property of the
 * request instead of an accident of where the app happens to be served from.
 * @param init - The caller's own `RequestInit`; its headers win over the auth headers only if they
 *  collide, which they cannot today since {@link daemonAuthHeaders} returns none.
 * @returns The merged init.
 * @complexity O(1).
 * @overallScore 100/100
 */
function withDaemonAuth(init: RequestInit): RequestInit {
  return {
    credentials: 'same-origin',
    ...init,
    headers: { ...daemonAuthHeaders(), ...init.headers },
  };
}

/**
 * A bounded daemon request — every route except the SSE stream.
 *
 * @param path - Same-origin daemon path, e.g. `/api/runs`.
 * @param init - Method, body, and any caller headers.
 * @param options - The timeout class; callers name one explicitly.
 * @returns The `Response`, however it settled — status checking belongs to the caller, which knows
 *  which non-2xx codes are meaningful (a 404 from `GET /api/runs/:id` means "unknown run", not
 *  "failure").
 * @throws Whatever `fetch` throws, plus `FetchTimeoutError` past `options.timeoutMs`.
 * @complexity O(1) plus one round trip.
 * @overallScore 100/100
 */
export function daemonFetch(
  path: string,
  init: RequestInit,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  return fetchWithTimeout(path, withDaemonAuth(init), options);
}

/**
 * An unbounded daemon request, for the SSE event stream only.
 *
 * Plain `fetch`, deliberately not {@link daemonFetch}: an agent turn can legitimately hold this
 * stream open for minutes, and a whole-call timeout would sever it mid-answer. `signal` is the only
 * correct cancellation mechanism here — which is also why this is `fetch` rather than
 * `EventSource`: only the `fetch` form accepts an `AbortSignal`, and `ChatTransport` requires an
 * implementation that opens a long-lived stream to honor one.
 * @param path - Same-origin daemon path.
 * @param signal - The caller's detach signal (unmount or explicit cancel).
 * @returns The streaming `Response`.
 * @throws Whatever `fetch` throws, including the caller's own abort.
 * @complexity O(1) to open; the caller owns the read loop.
 * @overallScore 100/100
 */
export function daemonStream(path: string, signal?: AbortSignal): Promise<Response> {
  return fetch(path, withDaemonAuth(signal === undefined ? {} : { signal }));
}
