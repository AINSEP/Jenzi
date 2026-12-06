import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createNativeFolderPicker } from '@jini-ai/cms/fs-files/native-folder-picker';
import { createApi } from './api.ts';
import { startEmbeddedVite } from './embedded-vite.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(root, '../..');

export async function startShell({
  defaultDataDir = join(homedir(), '.jenzi', 'workspace'),
  folderPicker = createNativeFolderPicker({ platform: process.platform, env: process.env }),
} = {}) {
  const host = '127.0.0.1';
  const port = Number(process.env.JENZI_PORT ?? 5410);
  if (!Number.isInteger(port) || port < 5410 || port > 5419) throw new Error('JENZI_PORT must be between 5410 and 5419.');
  const url = `http://${host}:${port}`;
  const dataDir = resolve(process.env.JENZI_SHELL_DATA_DIR || defaultDataDir);
  const api = createApi({ dataDir, repoRoot, origin: url, folderPicker });
  const server = await startEmbeddedVite(() => createServer({
    configFile: false,
    root,
    cacheDir: resolve(dataDir, '.vite'),
    esbuild: { jsx: 'automatic' },
    server: { host, port, strictPort: true, hmr: false, cors: false,
      fs: { allow: [root, resolve(root, '../../node_modules')],
        deny: ['**/.env*', '*.{crt,pem}', '**/.git/**', '**/ADS-memory/**', '**/.claude/**'] } },
    plugins: [{ name: 'jenzi-local-tools', configureServer(vite) { vite.middlewares.use(api.handle); } }],
  }));
  try { await server.listen(); } catch (error) { await Promise.all([api.close(), server.close()]); throw error; }
  return { url, readApp: api.readApp, close: async () => { await Promise.all([api.close(), server.close()]); } };
}
