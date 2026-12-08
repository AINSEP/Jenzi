import type { WebviewTag } from 'electron';

/** The session-history state exposed by one embedded project surface. */
export interface ProjectHistory {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
}

export const NO_PROJECT_HISTORY: ProjectHistory = { canGoBack: false, canGoForward: false };

/** Electron throws from webview methods until the guest is attached, so every toolbar read uses
 * this guarded boundary rather than letting an early click break the desktop renderer. */
export function readProjectHistory(guest: WebviewTag | null | undefined): ProjectHistory {
  if (!guest) return NO_PROJECT_HISTORY;
  try {
    return { canGoBack: guest.canGoBack(), canGoForward: guest.canGoForward() };
  } catch {
    return NO_PROJECT_HISTORY;
  }
}

/** Moves one step in the guest's own history when that step currently exists. */
export function stepProjectHistory({ guest, direction }: {
  guest: WebviewTag | null | undefined;
  direction: 'back' | 'forward';
}): boolean {
  if (!guest) return false;
  const history = readProjectHistory(guest);
  if (direction === 'back' ? !history.canGoBack : !history.canGoForward) return false;
  try {
    if (direction === 'back') guest.goBack(); else guest.goForward();
    return true;
  } catch {
    return false;
  }
}

/** Reloads in place so the guest keeps its back/forward stack. */
export function reloadProjectGuest(guest: WebviewTag | null | undefined): boolean {
  if (!guest) return false;
  try {
    guest.reload();
    return true;
  } catch {
    return false;
  }
}
