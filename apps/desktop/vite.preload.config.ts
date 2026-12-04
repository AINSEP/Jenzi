import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * @file Builds the `contextBridge` preload as a single CommonJS file, `dist/preload.cjs`.
 *
 * Two constraints force this build to exist rather than letting `tsc` emit the preload alongside
 * `main.js`:
 *
 * 1. **`.cjs`, not `.js`.** This package is `"type": "module"`, so a `.js` file is ESM — and Electron
 *    cannot load an ESM preload into a renderer with `sandbox: true` (`src/main.ts`'s
 *    `createBrowserWindow`). It fails SILENTLY: no main-process error, no renderer error, the
 *    preload simply never runs and `window.jenzi` is never defined. The renderer's only symptom is
 *    `jenziClient.ts`'s bridge-missing state — "this view only works inside the Jenzi desktop app" —
 *    shown from inside the desktop app, which reads as the window being broken rather than the
 *    preload being unloadable. The `.cjs` extension is what opts this one file back out of the
 *    package's ESM default.
 *
 * 2. **Bundled, not a module graph.** A sandboxed preload does not get Node's `require` for
 *    arbitrary local files, so `preload.ts`'s import of `./project-contracts.js` cannot survive as a
 *    runtime import — it has to be inlined. `electron` stays external: the sandboxed preload gets
 *    that one from Electron itself.
 *
 * `tsconfig.json` still compiles `src/preload.ts` as part of the main program, purely for its
 * typecheck. The `dist/preload.js` that falls out of that is dead output — `src/main.ts` points at
 * `preload.cjs` and nothing imports the other one.
 */
export default defineConfig({
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    // `tsc` owns the rest of `dist/`; this build only adds one file to it.
    emptyOutDir: false,
    target: 'node20',
    // A preload is read by a human debugging why the bridge is absent far more often than it is
    // read by a parser under time pressure. Twelve kilobytes is not worth minifying.
    minify: false,
    lib: {
      entry: path.resolve(__dirname, 'src/preload.ts'),
      formats: ['cjs'],
      fileName: () => 'preload.cjs',
    },
    rollupOptions: {
      external: ['electron'],
    },
  },
});
