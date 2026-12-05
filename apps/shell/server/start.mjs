import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createApi } from './api.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

export async function startShell() {
  const host = '127.0.0.1';
  const port = Number(process.env.JENZI_PORT ?? 5410);
  if (!Number.isInteger(port) || port < 5410 || port > 5419) throw new Error('JENZI_PORT must be between 5410 and 5419.');
  const url = `http://${host}:${port}`;
  const dataDir = process.env.JENZI_SHELL_DATA_DIR
    ? resolve(process.env.JENZI_SHELL_DATA_DIR)
    : fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/jenzi-shell-data', import.meta.url));
  const api = createApi({ dataDir, origin: url });
  const server = await createServer({
    configFile: false,
    root,
    cacheDir: resolve(dataDir, '.vite'),
    esbuild: { jsx: 'automatic' },
    server: { host, port, strictPort: true, hmr: false, fs: { allow: [root, resolve(root, '../../node_modules')], deny: ['**/.env*', '**/.git/**', '**/ADS-memory/**', '**/.claude/**'] } },
    plugins: [{ name: 'jenzi-local-tools', configureServer(vite) { vite.middlewares.use(api.handle); } }],
  });
  try { await server.listen(); } catch (error) { await Promise.all([api.close(), server.close()]); throw error; }
  return { url, close: async () => { await api.close(); await server.close(); } };
}
