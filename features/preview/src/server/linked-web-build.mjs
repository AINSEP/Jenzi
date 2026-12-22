import { resolve, sep } from 'node:path';
import { build } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { linkedImportResolver, manifestPackages, starterRequiredExit } from './linked-web-imports.mjs';

// The core/ ban arrives as one JSON argument: its message holds a NUL placeholder, and argv cannot carry NUL bytes.
const [stage, outDir, base, api, previewErrorScript, webDir, coreDir, coreBanJson = '{}', extraImports = ''] = process.argv.slice(2);
// No default layout: Both apps exist as web/ + core/ and the older apps/web + packages/core, so every caller names its own.
if (!webDir || !coreDir) throw new Error('linked-web-build needs the app\'s web and core folders.');
const root = resolve(stage, webDir);
const core = resolve(stage, coreDir) + sep;
const sources = [resolve(root, 'src') + sep, core];
const publicDir = resolve(stage, 'public');
const assetModule = '\0jenzi-asset:';
function assetPath(name, importer) {
  if (!importer || !/^\.{1,2}\//.test(name) || /[\\?]/.test(name)) return;
  const path = resolve(importer, '..', name);
  if (!path.startsWith(stage + sep)) return;
  const relative = path.slice(stage.length + 1).split(sep).join('/');
  if (!/^(?:assets|(?:apps\/)?(?:web|mobile)\/assets)\//.test(relative)) return;
  if (existsSync(resolve(publicDir, relative))) return relative;
}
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
  configFile: false, root, base, envDir: false, publicDir: existsSync(publicDir) ? publicDir : false, esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ['react', 'react-dom'] },
  define: { 'import.meta.env.VITE_BOARD_API': JSON.stringify(api) },
  build: { outDir, emptyOutDir: true, assetsDir: 'web-assets', modulePreload: false },
  plugins: [{
    name: 'jenzi-linked-imports', enforce: 'pre',
    transformIndexHtml: { order: 'post', handler: () => [
      { tag: 'script', injectTo: 'head-prepend', children: previewErrorScript },
    ] },
    load(id) {
      if (id.startsWith(assetModule)) return 'export default ' + JSON.stringify(base + id.slice(assetModule.length).split('/').map(encodeURIComponent).join('/'));
    },
    resolveId(name, importer) {
      const asset = assetPath(name, importer);
      if (asset) return assetModule + asset;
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
