import { resolve, sep } from 'node:path';
import { build } from 'vite';

const [stage, outDir, base, api, previewErrorScript, webDir, coreDir, coreBan, coreBanMessage, extraImports = ''] = process.argv.slice(2);
// No default layout: Both apps exist as web/ + core/ and the older apps/web + packages/core, so every caller names its own.
if (!webDir || !coreDir) throw new Error('linked-web-build needs the app\'s web and core folders.');
const root = resolve(stage, webDir);
const core = resolve(stage, coreDir) + sep;
const sources = [resolve(root, 'src') + sep, core];
// The shared core is also bundled for the phone, so it may not import react-dom, React Native or Expo.
const platformImport = coreBan ? new RegExp(coreBan) : undefined;
// Jenzi's own packages. A web face that imports lucide-react builds from the Expo download, which carries it (extraImports).
const allowed = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', '@jini-ai/ui/theme', ...extraImports.split(',').filter(Boolean)]);
await build({
  configFile: false, root, base, envDir: false, publicDir: false, esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_BOARD_API': JSON.stringify(api) },
  build: { outDir, emptyOutDir: true, assetsDir: 'web-assets', modulePreload: false },
  plugins: [{
    name: 'jenzi-linked-imports', enforce: 'pre',
    transformIndexHtml: { order: 'post', handler: () => [
      { tag: 'script', injectTo: 'head-prepend', children: previewErrorScript },
    ] },
    resolveId(name, importer) {
      if (!importer || !sources.some((src) => importer.startsWith(src))) return;
      if (platformImport && importer.startsWith(core) && platformImport.test(name)) throw new Error(coreBanMessage.replace('\0', name));
      if (allowed.has(name)) return;
      if (/^\.{1,2}\//.test(name) && sources.some((src) => resolve(importer, '..', name).startsWith(src))) return;
      throw new Error('Unsupported linked web import: ' + name + '. The web face can import ' + [...allowed].join(', ') + ' and its own files.');
    },
  }],
});
