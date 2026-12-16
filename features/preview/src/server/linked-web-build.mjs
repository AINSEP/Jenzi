import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { readFileSync } from 'node:fs';
import { linkedImportResolver, manifestPackages } from './linked-web-imports.mjs';

// The core/ ban arrives as one JSON argument: its message holds a NUL placeholder, and argv cannot carry NUL bytes.
const [stage, outDir, base, api, previewErrorScript, webDir, coreDir, coreBanJson = '{}', extraImports = ''] = process.argv.slice(2);
// No default layout: Both apps exist as web/ + core/ and the older apps/web + packages/core, so every caller names its own.
if (!webDir || !coreDir) throw new Error('linked-web-build needs the app\'s web and core folders.');
const root = resolve(stage, webDir);
const core = resolve(stage, coreDir) + sep;
const sources = [resolve(root, 'src') + sep, core];
// The shared core is also bundled for the phone, so it may not import react-dom, React Native or Expo.
const { pattern: coreBan, message: coreBanMessage } = JSON.parse(coreBanJson);
// The app's own package.json files decide which packages the web face may import (owner 2026-12-16); Vite reports any
// that is not installed. A web face that imports lucide-react builds from the Expo download, which carries it (extraImports).
const manifests = [resolve(stage, 'package.json'), resolve(root, 'package.json')].map((path) => {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
});
const allowed = new Set([...manifestPackages(manifests), ...extraImports.split(',').filter(Boolean)]);
const checkImport = linkedImportResolver({ sources, core, coreBan, coreBanMessage, allowed });
await build({
  configFile: false, root, base, envDir: false, publicDir: false, esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_BOARD_API': JSON.stringify(api) },
  build: { outDir, emptyOutDir: true, assetsDir: 'web-assets', modulePreload: false },
  plugins: [{
    name: 'jenzi-linked-imports', enforce: 'pre',
    transformIndexHtml: { order: 'post', handler: () => [
      { tag: 'script', injectTo: 'head-prepend', children: previewErrorScript },
    ] },
    resolveId(name, importer) { return checkImport(name, importer); },
  }],
});
