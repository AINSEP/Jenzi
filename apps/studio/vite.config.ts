import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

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
    // Studio talks to `apps/server`'s daemon (Stage 2 of `12-server-reuse-plan.md` §6).
    // Proxied rather than fetched cross-origin so the browser sends same-origin requests and
    // the daemon's origin guard stays on; `ZANA_SERVER_URL` retargets it without a code edit.
    proxy: { '/api': { target: process.env.ZANA_SERVER_URL ?? 'http://127.0.0.1:5473', changeOrigin: true } },
  },
});
