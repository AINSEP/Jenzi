/** @param {string} path */
export function isSessionPath(path) {
  return /^\/api\/(?:tools\/call|preview\/changes|attachments|design\/(?:asset|capture)|terminals(?:\/.*)?|(?:plugins|plugin-assets|ai-providers)\/.*)$/.test(path);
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
