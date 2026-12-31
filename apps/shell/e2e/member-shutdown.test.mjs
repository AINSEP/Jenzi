import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindAppBackend } from '../server/composition/slices/app-backend.ts';
import { createPortPlan } from '../server/port-plan.ts';

test('closing the member site lets an accepted request finish', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'member-close-'));
  const backend = bindAppBackend(profile, 'http://127.0.0.1:5490', { record: assert.fail }, createPortPlan(5490, '5490-5499'));
  t.after(async () => {
    await backend.close();
    await rm(profile, { recursive: true, force: true });
  });
  const id = randomUUID();
  await backend.enable(id);
  const { appUrl } = await backend.status(id, true);
  const started = channel('http.server.request.start');
  const accepted = Promise.withResolvers();
  const observe = ({ request }) => {
    if (request.headers.host === new URL(appUrl).host) accepted.resolve();
  };
  started.subscribe(observe);
  t.after(() => started.unsubscribe(observe));
  const client = request(appUrl + '/signin', { method: 'POST', headers: {
    origin: appUrl, 'content-type': 'application/x-www-form-urlencoded',
  } });
  const response = once(client, 'response');
  client.flushHeaders();
  await Promise.race([accepted.promise, response]);
  const closing = backend.close();
  setImmediate(() => client.end('email=&password='));
  const [[reply]] = await Promise.all([response, closing]);
  reply.resume();
  assert.equal(reply.statusCode, 401);
});
