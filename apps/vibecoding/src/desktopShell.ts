/**
 * @file Whether this page is running inside Jenzi's Electron shell rather than a plain browser tab.
 *
 * The shell stamps `?shell=desktop` onto the URL it loads (`apps/desktop/src/vibecoding-target.ts`'s
 * `markAsDesktopShell`) instead of exposing a preload-injected flag or an IPC bridge — the desktop
 * main process already commits to shipping neither (`apps/desktop/src/main.ts`'s module doc), and a
 * query param needs neither. It rides on the URL the shell already builds for itself.
 *
 * It is inert in a plain browser tab: hitting `:5273` directly never sets the param, so
 * {@link IS_DESKTOP_SHELL} is `false` there and nothing downstream (the traffic-light inset in
 * `styles/app.css`'s `.app--desktop .topbar`) ever applies outside Electron.
 */

/**
 * `true` only when the page was loaded with the desktop shell's `?shell=desktop` marker.
 *
 * A module-level constant rather than `App.hooks.ts` state: the flag is fixed for the page's whole
 * lifetime (there is no client-side navigation here that could carry it in or out of desktop mode),
 * so re-deriving it on every render would just be re-reading the same unchanging URL.
 */
export const IS_DESKTOP_SHELL: boolean = new URLSearchParams(window.location.search).get('shell') === 'desktop';
