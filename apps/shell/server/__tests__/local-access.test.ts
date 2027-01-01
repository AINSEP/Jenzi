import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localAccessPolicy } from '../local-access.ts';

test('a link on another site can open a Jenzi page but cannot frame it, load its parts or call its API', async t => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-local-access-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const access = await localAccessPolicy(data, 'http://127.0.0.1:5410', 'owner');
  const link = { host: '127.0.0.1:5410', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  const status = (url: string, headers: Record<string, string> = {}, method = 'GET', upgrade = false) =>
    access.admit({ method, url, headers: { ...link, ...headers } } as unknown as IncomingMessage, upgrade).status;

  assert.equal(status('/'), 200);
  assert.equal(status('/workspace?app=pantry'), 200);

  assert.equal(status('/', { 'sec-fetch-dest': 'iframe' }), 403);
  assert.equal(status('/src/main.tsx', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }), 403);
  assert.equal(status('/', { host: 'foreign.invalid' }), 403);
  assert.equal(status('/', { origin: 'https://foreign.invalid' }, 'POST'), 403);
  assert.equal(status('/', {}, 'POST'), 403);
  assert.equal(status('/api/settings/personal-cli-tools'), 403);
  assert.equal(status('/', {}, 'GET', true), 403);
});

test('each header the access decision reads appears once', async t => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-local-access-'));
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(data, { recursive: true, force: true });
  });
  const { port } = server.address() as AddressInfo;
  const origin = 'http://127.0.0.1:' + port;
  const access = await localAccessPolicy(data, origin, 'owner');
  server.on('request', (incoming, response) => { response.writeHead(access.admit(incoming).status).end(); });
  const send = (headers: string[]) => new Promise<number>((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path: '/api/settings', method: 'GET', headers, agent: false }, response => {
      response.resume();
      resolve(response.statusCode!);
    });
    outgoing.on('error', reject).end();
  });
  const single = { Host: '127.0.0.1:' + port, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty', 'Content-Type': 'application/json', Cookie: 'theme=dark', Authorization: 'Bearer fixture',
    'X-Jenzi-Session': access.sessionHeaders()['x-jenzi-session']!, Accept: '*/*' };
  const all = Object.entries(single).flat();
  assert.equal(await send(all), 200);
  for (const [name, value] of Object.entries(single)) {
    const expected = name === 'Accept' ? 200 : name === 'Host' ? [400, 403] : 403;
    const status = await send([...all, name.toLowerCase(), value]);
    assert.ok([expected].flat().includes(status), name + ': ' + status);
  }
});
