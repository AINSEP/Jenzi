import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { readFileSync } from 'node:fs';
import { linkedImportResolver, manifestPackages, starterRequiredExit } from './linked-web-imports.mjs';

// The core/ ban arrives as one JSON argument: its message holds a NUL placeholder, and argv cannot carry NUL bytes.
const [stage, outDir, base, api, previewErrorScript, webDir, coreDir, coreBanJson = '{}', extraImports = ''] = process.argv.slice(2);
// No default layout: Both apps exist as web/ + core/ and the older apps/web + packages/core, so every caller names its own.
if (!webDir || !coreDir) throw new Error('linked-web-build needs the app\'s web and core folders.');
const root = resolve(stage, webDir);
const core = resolve(stage, coreDir) + sep;
const sources = [resolve(root, 'src') + sep, core];
// The shared core is also bundled for the phone, so it may not import react-dom, React Native or Expo.
const { pattern: coreBan, message: coreBanMessage } = JSON.parse(coreBanJson);
// The locked starter and the app's approved direct packages define the web face's imports.
const manifests = [resolve(stage, 'package.json'), resolve(root, 'package.json')].map((path) => {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
});
const overlay = new Set(extraImports.split(',').filter(Boolean));
const allowed = new Set([...manifestPackages(manifests), ...overlay]);
const checkImport = linkedImportResolver({ sources, core, coreBan, coreBanMessage, allowed });
let starterMissing = false;
await build({
  configFile: false, root, base, envDir: false, publicDir: false, esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ['react', 'react-dom'] },
  define: { 'import.meta.env.VITE_BOARD_API': JSON.stringify(api) },
  build: { outDir, emptyOutDir: true, assetsDir: 'web-assets', modulePreload: false },
  plugins: [{
    name: 'jenzi-linked-imports', enforce: 'pre',
    transformIndexHtml: { order: 'post', handler: () => [
      { tag: 'script', injectTo: 'head-prepend', children: previewErrorScript },
    ] },
    resolveId(name, importer) {
      // Only a real Vite import can require the legacy starter's icon package.
      if (importer && sources.some(source => importer.startsWith(source)) &&
          /^lucide-react(?:\/|$)/.test(name) && !overlay.has('lucide-react')) {
        starterMissing = true;
        throw new Error('The linked starter supplies lucide-react.');
      }
      return checkImport(name, importer);
    },
  }],
}).catch(error => {
  if (!starterMissing) throw error;
  process.exitCode = starterRequiredExit;
});
