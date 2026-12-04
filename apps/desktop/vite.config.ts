import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @file Bundles the project-supervisor renderer (`src/renderer/**`) — the only Vite-built surface in
 * this package. `src/main.ts` and its siblings are compiled straight by `tsc` (`tsconfig.json`) and
 * never touch a browser; `tsconfig.json` excludes `src/renderer` for exactly this reason — the two
 * builds have incompatible settings (Node/ES2023, no DOM vs. browser/react-jsx) and were never meant
 * to share one program. `tsconfig.renderer.json` is this build's own type-check config.
 *
 * Port 5573 continues the sequence Jenzi's other dev servers already use: vibecoding `:5273`
 * (`apps/vibecoding/vite.config.ts`), admin `:5373` (`apps/admin/vite.config.ts`), the daemon `:5473` —
 * the next free `x73`. `:5173`/`:5174` were deliberately not reused: both were live on this machine
 * while this was built, but as Tovu-Runner's own dev servers (a different product's checkout) — not
 * ports Jenzi has ever claimed.
 */
const appVersion = (
  JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string }
).version;

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  // Relative, not Vite's default absolute '/': a packaged app loads `dist-renderer/index.html` with
  // no server behind it (see `12-server-reuse-plan.md`-style precedent in `apps/vibecoding`), and an
  // absolute base breaks asset resolution the moment there is no origin to root it against.
  base: './',
  plugins: [react()],
  define: {
    __JENZI_APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    port: 5573,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, 'dist-renderer'),
    emptyOutDir: true,
  },
});
