// The phone's pure intent lifecycle: cold and warm links, back and resume.
// It names no platform API, so the adapter binds Linking, BackHandler and AppState to it
// and a Node test can drive it with injected interfaces.

import type { AppIntent } from '../../core/ports.ts';
import { formatBoardRoute, parseBoardRoute, type RouteConfig } from '../../core/routes.ts';

export type IntentSession = {
  /** Read the launch link once. A warm link that arrived first wins. */
  initial(): Promise<void>;
  /** A link delivered while the app is running. */
  warm(href: string): void;
  /** Re-announce the current intent. Never re-reads the launch link. */
  resume(): void;
  navigate(intent: AppIntent): void;
  back(): AppIntent;
  current(): AppIntent | null;
  subscribe(listener: (intent: AppIntent) => void): () => void;
};

/** Keep one intent current across cold start, warm links, back and resume.
 * @param input - The route config and the one platform read for the launch link.
 * @returns A session whose link handling is deduplicated and idempotent.
 */
export function createIntentSession({ config, readInitialUrl }: {
  config: RouteConfig;
  readInitialUrl: () => Promise<string | null>;
}): IntentSession {
  const listeners = new Set<(intent: AppIntent) => void>();
  let currentIntent: AppIntent | null = null;
  let deliveredHref: string | null = null;
  let superseded = false;
  let coldConsumed = false;

  function commit(intent: AppIntent) {
    // A local route is newer than any pending cold read.
    superseded = true;
    const same = currentIntent?.screen === intent.screen && JSON.stringify(currentIntent) === JSON.stringify(intent);
    if (same) return;
    currentIntent = intent;
    deliveredHref = formatBoardRoute(intent);
    for (const listener of listeners) listener(intent);
  }

  function deliver(href: string): boolean {
    // Cold start, a warm event and a resume can all carry the same link.
    if (href === deliveredHref) return false;
    deliveredHref = href;
    const parsed = parseBoardRoute({ href, config });
    if (!parsed.ok) return false;
    currentIntent = parsed.route;
    for (const listener of listeners) listener(parsed.route);
    return true;
  }

  async function initial() {
    // Consumed even when a warm route wins: the launch link is never replayed after back or resume.
    if (coldConsumed) return;
    coldConsumed = true;
    let href: string | null = null;
    try { href = await readInitialUrl(); } catch { return; /* No link is not an error. */ }
    if (!href || superseded) return;
    deliver(href);
  }

  return {
    initial,
    warm(href) { if (deliver(href)) superseded = true; },
    resume() { if (currentIntent) for (const listener of listeners) listener(currentIntent); },
    navigate(intent) { commit(intent); },
    back() {
      if (currentIntent?.screen === 'boardItem') commit({ screen: 'board' });
      return currentIntent ?? { screen: 'board' };
    },
    current: () => currentIntent,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
