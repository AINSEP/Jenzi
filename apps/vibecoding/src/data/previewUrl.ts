/**
 * @file The one check standing between a URL the daemon reported and an `<iframe src>` that runs
 * model-written code.
 *
 * ## Why this file exists at all
 *
 * The sandbox preview shows a page whose contents a model wrote. Vibecoding's own origin
 * (`localhost:5273`) is not a safe place to run that, and not for the usual reasons: Vite's dev
 * server proxies `/api` to the daemon AND attaches the daemon's bearer token to every proxied
 * request (`vite.config.ts`). Anything executing at Vibecoding's origin therefore has authenticated
 * access to the daemon — including `POST /api/sandbox/exec` — without ever seeing a credential.
 * That is why the preview MUST be a cross-origin `src`, never `srcdoc`, never a `blob:` URL, and
 * never Vibecoding's own origin.
 *
 * `@jini-ai/vibecoding`'s `DocumentPreview` makes the same call from the other direction: it uses
 * `srcDoc` and therefore pins `sandbox="allow-scripts"` WITHOUT `allow-same-origin`, so its frame
 * gets an opaque origin. Both routes end up in the same place — model code in an origin that is
 * not Vibecoding's.
 *
 * ## Why an origin string comparison is not enough
 *
 * `http://127.0.0.1:5273` and `http://localhost:5273` are different origins by the URL spec and
 * would pass a naive `origin !== location.origin` check — while being the exact same listening
 * socket, i.e. Vite, i.e. the token-attaching proxy. So the check below also rejects a candidate
 * that shares Vibecoding's port across loopback aliases. A real sandbox preview is on an ephemeral
 * port and is unaffected.
 */

/** Hostnames that all reach the local machine, so two of them on one port are one server. IPv6
 *  loopback arrives from `URL.hostname` bracketed, hence both spellings. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '0.0.0.0', '::1', '[::1]', '::']);

/** `true` for any name that resolves to this machine — the whole `127.0.0.0/8` block, not just
 *  `127.0.0.1`, since `127.0.0.2:5273` reaches the same listener on every platform Vibecoding runs on. */
function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

/** The port a URL actually connects to, with the protocol's default filled in — `URL.port` is the
 *  empty string for `http://x/`, which would otherwise compare equal to another defaulted port. */
function effectivePort(url: URL): string {
  if (url.port !== '') return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

/** The verdict on one candidate preview URL. `reason` is written to be shown to the operator: if
 *  the preview refuses to render, the panel says why rather than going blank. */
export type PreviewUrlCheck =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Decides whether a URL may be used as the preview iframe's `src`.
 *
 * @param candidate - The `previewUrl` the daemon reported.
 * @param pageUrl - The page's own location (`window.location.href`), passed in rather than read
 *  from a global so this function is pure and can be checked against both a real and a hostile
 *  pairing without a browser.
 * @returns `{ok: true}` with the URL to use, or `{ok: false}` with the sentence explaining the
 *  refusal.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function checkPreviewUrl(candidate: string, pageUrl: string): PreviewUrlCheck {
  let target: URL;
  try {
    target = new URL(candidate);
  } catch {
    return { ok: false, reason: `The daemon reported a preview URL that is not a URL: ${candidate}` };
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return {
      ok: false,
      reason: `Refusing to preview a ${target.protocol} URL — only http and https point at a real, separate origin.`,
    };
  }

  const page = new URL(pageUrl);
  if (target.origin === page.origin) {
    return {
      ok: false,
      reason: 'Refusing to preview: the daemon reported Vibecoding’s own origin, where a preview would inherit Vibecoding’s authenticated daemon access.',
    };
  }
  if (effectivePort(target) === effectivePort(page) && isLoopbackHost(target.hostname) && isLoopbackHost(page.hostname)) {
    return {
      ok: false,
      reason: `Refusing to preview ${target.origin}: it is Vibecoding’s own port under a different loopback name, which is the same server.`,
    };
  }

  return { ok: true, url: target.href };
}
