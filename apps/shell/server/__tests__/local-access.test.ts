import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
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
