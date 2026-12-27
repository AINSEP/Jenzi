import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ToolInputError } from '@jini-ai/core';
import * as appMedia from '../server/app-media.ts';
import * as plugins from '../server/composition/slices/plugins.ts';
import * as shipping from '../server/composition/slices/shipping.ts';

// The real modules, each with the one call this test breaks.
mock.module(new URL('../server/composition/slices/plugins.ts', import.meta.url).href, { namedExports: { ...plugins,
  async bindPlugins(...args) {
    const bound = await plugins.bindPlugins(...args);
    bound.surfaces.list = async () => { throw new Error('plugin records cannot be read'); };
    return bound;
  } } });
mock.module(new URL('../server/composition/slices/shipping.ts', import.meta.url).href, { namedExports: { ...shipping,
  bindShipping(ports) {
    return { ...shipping.bindShipping(ports), ownerDispatch: async () => { throw new Error('publishing records cannot be read'); } };
  } } });
mock.module(new URL('../server/app-media.ts', import.meta.url).href, { namedExports: { ...appMedia,
  readyAppMedia: async () => { throw new ToolInputError({ message: 'This app is being removed.' }); } } });
const { createApi } = await import('../server/api.ts');
const { createPortPlan, listenTcp } = await import('../server/port-plan.ts');

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(repoRoot, 'ADS-memory/.local-artifacts/obs-scratch');

test('an HTTP failure keeps its own reason and status', async t => {
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(join(scratch, 'status-'));
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5478), process.env.JENZI_PORT_RANGE ?? '5470-5479');
  const origin = 'http://127.0.0.1:' + portPlan.shellPort;
  const api = await createApi({ dataDir, repoRoot, origin, portPlan, agyConfigHome: dataDir });
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()));
  t.after(async () => {
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), api.close()]);
  });
  await listenTcp(server, portPlan.shellPort, '127.0.0.1');

  const listed = await fetch(origin + '/api/plugins/any/surfaces',
    { headers: { ...api.sessionHeaders(), origin, 'sec-fetch-site': 'same-origin' } });
  const body = await listed.json();
  assert.equal(listed.status, 500, JSON.stringify(body));
  assert.match(body.errorId ?? '', /^ERR-/);
  assert.doesNotMatch(body.error, /plugin records/);

  const headers = { ...api.sessionHeaders(), origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  const call = async (tool, input) => {
    const response = await fetch(origin + '/api/tools/call', { method: 'POST', headers, body: JSON.stringify({ tool, input }) });
    return { status: response.status, ...await response.json() };
  };
  const published = await call('shipping.providers', {});
  assert.equal(published.status, 500, JSON.stringify(published));
  assert.match(published.errorId ?? '', /^ERR-/);

  const { id } = await call('apps.create', { name: 'Media', platform: 'react' });
  const media = await fetch(origin + '/api/app-media/' + id, { headers });
  assert.deepEqual([media.status, (await media.json()).error], [400, 'This app is being removed.']);
});
