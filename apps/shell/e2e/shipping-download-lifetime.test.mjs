import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a source ZIP URL works once for the app that issued it', { timeout: 60_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await fx.call('apps.create', { name: 'ZIP handoff', platform: 'react' });
  const other = await fx.call('apps.create', { name: 'Different ZIP app', platform: 'react' });
  const { revision } = await fx.call('workspace.read_source', { id });
  const saved = await fx.call('workspace.write_files', { id, revision, files: {
    'web/src/App.jsx': 'export default function App() { return <h1>Reviewed ZIP</h1>; }',
  } });
  const offer = await fx.call('shipping.download', { id, webOnly: true });
  assert.equal(offer.revision, saved.revision.revisionId);
  assert.equal(offer.filename, 'zip-handoff-web.zip');

  const download = (path, method = 'GET') => fetch(new URL(path, fx.url), {
    method, headers: { ...fx.sessionHeaders(), 'sec-fetch-site': 'same-origin' },
  });
  assert.equal((await download(offer.url, 'HEAD')).status, 403);
  assert.equal((await download(offer.url.replace(id, other.id))).status, 404);

  const response = await download(offer.url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="zip-handoff-web.zip"');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(bytes.byteLength, Number(response.headers.get('content-length')));
  assert.deepEqual(bytes.slice(0, 4), Uint8Array.of(0x50, 0x4b, 0x03, 0x04));
  assert.equal((await download(offer.url)).status, 404);
});
