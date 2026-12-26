import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mock, test } from 'node:test';
import { createPortPlan, listenTcp } from '../server/port-plan.ts';
import { sandboxShell } from './sandbox-shell.mjs';
import { unsealDirs } from './sealed-guidance.mjs';
import { shellTools } from './shell-tools.mjs';

test('The shell starts and lists apps when the bundled code checker is missing', { timeout: 60_000 }, async t => {
  const checker = fileURLToPath(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url));
  const { readFileSync } = fs;
  const read = mock.method(fs, 'readFileSync', (path, ...options) => {
    if ((path instanceof URL ? fileURLToPath(path) : path) === checker) {
      throw Object.assign(new Error('Bundled checker is missing'), { code: 'ENOENT' });
    }
    return readFileSync(path, ...options);
  });
  syncBuiltinESMExports();
  t.after(() => {
    read.mock.restore();
    syncBuiltinESMExports();
  });
  const { createApi } = await import('../server/api.ts');
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-checker-startup-'));
  const isolated = await sandboxShell(dataDir);
  const server = createServer();
  let api;
  t.after(async () => {
    try {
      await api?.close();
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      isolated.restore();
      await unsealDirs({ root: dataDir });
      await rm(dataDir, { recursive: true, force: true });
    }
  });
  await listenTcp(server, 0, '127.0.0.1');
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port;
  api = await createApi({ dataDir, repoRoot: fileURLToPath(new URL('../../../', import.meta.url)),
    origin: url, portPlan: createPortPlan(port, `${port}-${port}`), warmCliInventory: false,
    folderPicker: { available: false, pick: async () => null } });
  server.on('request', (req, res) => api.handle(req, res, () => res.writeHead(404).end()));
  const { call, request } = shellTools({ url, sessionHeaders: api.sessionHeaders });
  assert.deepEqual(await call('apps.list', {}), []);
  const response = await request('apps.create', { name: 'Linked app', platform: 'linked' });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /bundled code checker is unavailable/i);
  assert.deepEqual(await call('apps.list', {}), []);
});
