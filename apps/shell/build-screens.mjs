import { cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';

const require = createRequire(import.meta.url);
const root = import.meta.dirname;
const { dependencies, devDependencies } = require('./package.json');
const jini = Object.keys({ ...dependencies, ...devDependencies }).filter(name => name.startsWith('@jini-ai/'));
const outDir = resolve(process.argv[2] ?? join(root, 'dist'));
await build({
  root, configFile: false, envFile: false, appType: 'mpa',
  define: { __JENZI_STORE_FIXTURE__: 'false', __PREBLURRED_WALLPAPER__: 'false' },
  resolve: { dedupe: ['react', 'react-dom', ...jini] },
  esbuild: { jsx: 'automatic' },
  worker: { format: 'es' },
  build: { outDir, target: 'chrome140' },
});
await cp(join(dirname(require.resolve('@excalidraw/excalidraw')), 'fonts'),
  join(outDir, 'excalidraw/fonts'), { recursive: true });
