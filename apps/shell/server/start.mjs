import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createNativeFolderPicker } from '@jini-ai/cms/fs-files/native-folder-picker';
import { createApi } from './api.ts';
import { startEmbeddedVite } from './embedded-vite.ts';
import { createPortPlan, portInUse } from './port-plan.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(root, '../..');

/** @param {{ defaultDataDir?: string, folderPicker?: ReturnType<typeof createNativeFolderPicker>,
 * host?: '127.0.0.1' | '::1', port?: number, portPlan?: import('./port-plan.ts').PortPlan,
 * linkedPreview?: import('./linked.ts').LinkedPreviewListeners, agyConfigHome?: string }} options */
export async function startShell({
  defaultDataDir = join(homedir(), '.jenzi', 'workspace'),
  folderPicker = createNativeFolderPicker({ platform: process.platform, env: process.env }),
  host = '127.0.0.1', port, portPlan = createPortPlan(port), linkedPreview, agyConfigHome,
} = {}) {
  const shellPort = portPlan.shellPort;
  const url = `http://${host === '::1' ? '[::1]' : host}:${shellPort}`;
  const dataDir = resolve(process.env.JENZI_SHELL_DATA_DIR || defaultDataDir);
  const api = createApi({ dataDir, repoRoot, origin: url, folderPicker, portPlan, linkedPreview, agyConfigHome });
  const server = await startEmbeddedVite(() => createServer({
    configFile: false,
    root,
    cacheDir: resolve(dataDir, '.vite'),
    esbuild: { jsx: 'automatic' },
    resolve: { dedupe: ['react', 'react-dom'] },
    // Scan the optional engine up front so opening Design does not start a
    // second optimizer generation with a different React module in this tab.
    // Deep Jini hook paths are listed too: one found late (after the cache was
    // built) is bundled in a new generation with its own React -> black window.
    optimizeDeps: { include: ['@jini-ai/canvas/sketch-editor', '@jini-ai/canvas/adapters/excalidraw', '@excalidraw/excalidraw', '@jini-ai/admin/shell/hooks/use-sidebar-empty-click-toggle.hooks'] },
    server: { host, port: shellPort, strictPort: true, hmr: false, cors: false,
      fs: { allow: [root, resolve(root, '../../node_modules')],
        deny: ['**/.env*', '**/secrets.json*', '**/.jenzi-secrets-key*', '**/.trash-apps/**', '*.{crt,pem}', '**/.git/**', '**/ADS-memory/**', '**/.claude/**'] } },
    plugins: [{ name: 'jenzi-local-tools', configureServer(vite) { vite.middlewares.use(api.handle); } }],
  }));
  try { await server.listen(); }
  catch (error) {
    await Promise.allSettled([api.close(), server.close()]);
    if (portInUse(error)) throw new Error(`Jenzi shell port ${shellPort} is in use. Set JENZI_PORT to a free port in the range.`);
    throw error;
  }
  return { url, readApp: api.readApp, close: async () => { await Promise.all([api.close(), server.close()]); } };
}
