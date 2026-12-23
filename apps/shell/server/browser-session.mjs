// Playwright's default context pretends every page is 1280x720 on a non-Retina screen.
// In a real window on a Retina screen that draws framed previews at twice their width,
// and the page never follows the window's size. Use the window as it really is.
/** @type {import('playwright').BrowserContextOptions} */
export const shellWindow = { viewport: null };

/** @param {string} path */
export function isSessionPath(path) {
  return path.startsWith('/api/');
}

// Keep credentials in the launcher. Authenticate only requests made by the
// shell's own top frame to its exact origin, plus embedded plugin resources.
/** @param {import('playwright').BrowserContext} context
 * @param {Pick<Awaited<ReturnType<typeof import('./start.mjs').startShell>>, 'url' | 'sessionHeaders'>} shell */
export async function bindShellSession(context, shell) {
  await context.route(url => url.origin === shell.url && isSessionPath(url.pathname), route => {
    const request = route.request();
    if (request.serviceWorker() || request.isNavigationRequest()) return route.fallback();
    const frame = request.frame();
    const main = frame.page().mainFrame();
    if (URL.parse(main.url())?.origin !== shell.url ||
        (frame !== main && !new URL(request.url()).pathname.startsWith('/api/plugin-assets/'))) return route.fallback();
    return route.fallback({ headers: { ...request.headers(), ...shell.sessionHeaders() } });
  });
}
