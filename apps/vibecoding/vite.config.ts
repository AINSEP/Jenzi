import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The daemon's API token, or `null` when there is no daemon to talk to yet.
 *
 * `JINI_API_TOKEN` wins so an operator-run daemon works without a file. Otherwise this resolves the
 * token file the same way `apps/server/src/security.ts`'s `resolveTokenFile` does —
 * `JENZI_API_TOKEN_FILE`, else `~/.jenzi/api-token` (mode 0600).
 *
 * It is NOT `<dataDir>/api-token`, which is where this used to look. Agent runs execute at
 * `<dataDir>/workspace` with permissions bypassed, so a token beside it is one `../` from
 * model-authored code; the server now refuses to boot with the token there, which means the old
 * path resolves to a file nothing writes.
 *
 * A miss is not an error: Vibecoding starting before the server is ordinary, and the resulting 401s are
 * the honest signal.
 */
function readDaemonToken(): string | null {
  const fromEnv = (process.env.JINI_API_TOKEN ?? '').trim();
  if (fromEnv.length > 0) return fromEnv;
  const override = (process.env.JENZI_API_TOKEN_FILE ?? '').trim();
  const home = os.homedir();
  const file = path.resolve(override || path.join(home, '.jenzi', 'api-token'));
  let token: string;
  try {
    token = fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    if (override || (error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    // The proxy can start before the daemon has copied the existing token to its new path.
    try {
      token = fs.readFileSync(path.join(home, '.zana', 'api-token'), 'utf8').trim();
    } catch {
      return null;
    }
  }
  return token || null;
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5273,
    strictPort: false,
    // The `@jini-ai/*` deps are dev-time `npm link` symlinks into a sibling Jini checkout (see
    // `../../package.json`'s dependency comment) — mirrors Tovu's own `apps/admin/vite.config.ts`/
    // `apps/site-chat/vite.config.ts`, which hit and documented this exact fix first. Vite resolves
    // symlinks to their real path before checking `fs.allow`, so serving any package asset a
    // browser fetches at runtime (e.g. `RemixIcon`'s `import.meta.url`-relative font/CSS) needs
    // that real path allow-listed too, or Vite 403s it under `/@fs/`.
    fs: { allow: [__dirname, path.resolve(__dirname, '../../../Jini')] },
    // Vibecoding talks to `apps/server`'s daemon (Stage 2 of `12-server-reuse-plan.md` §6).
    // Proxied rather than fetched cross-origin so the browser sends same-origin requests and
    // the daemon's origin guard stays on; `JENZI_SERVER_URL` retargets it without a code edit.
    proxy: {
      '/api': {
        target: process.env.JENZI_SERVER_URL ?? 'http://127.0.0.1:5473',
        changeOrigin: true,
        // The daemon is gated by a bearer token (`apps/server/src/security.ts`), so the proxy has
        // to present one. It is attached HERE, in the dev server, rather than shipped to the
        // browser: Vite is a trusted local process that can read the token file, whereas anything
        // handed to the page is readable by any script running in that origin — which, once
        // previews exist, includes code a model wrote. The browser never sees the token.
        //
        // Read per-request, not once at config load: the daemon mints its token at boot, so a
        // value captured here would be stale for any daemon started after Vite.
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            const token = readDaemonToken();
            if (token !== null) proxyReq.setHeader('authorization', `Bearer ${token}`);
          });
        },
      },
    },
  },
});
