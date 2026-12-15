import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { bindDesignTools } from '../server/composition/slices/trash.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=', 'base64');

test('a scripted app chat adds art and captures the current Preview from Code without a prior visit', { timeout: 90_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Album' });
  const { revision } = await fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision, files: {
    'core/art.js': `export default "data:image/png;base64,${png.toString('base64')}";`,
    'web/src/App.jsx': `import React from 'react';
      export default function App() {
        const [route, setRoute] = React.useState(location.hash);
        React.useEffect(() => {
          const update = () => setRoute(location.hash);
          addEventListener('hashchange', update);
          return () => removeEventListener('hashchange', update);
        }, []);
        return route === '#album' ? <h1 data-jenzi-screen="album">Current album</h1> : <h1>Library</h1>;
      }`,
  } });
  const { id: boardId } = await fx.call('design.board.create', { id, title: 'Album covers' });
  for (const screen of ['https://example.invalid/', '</script><script>']) {
    const response = await fx.request('design.preview.capture', { id, boardId, screen });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /screen ID/);
  }
  const page = await fx.page('/workspace?app=' + id + '&tab=code');
  await page.setViewportSize({ width: 1500, height: 1000 });
  // The scripted browser uses Chromium's real screenshot at the Electron bridge boundary.
  await page.exposeFunction('capturePixels', async rect => {
    await page.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Current album' }).waitFor();
    return Array.from(await page.screenshot({ clip: rect, type: 'png' }));
  });
  await page.evaluate(() => {
    window.jenziPreview = { current: async () => undefined, onClosed: () => () => {},
      capture: async rect => new Uint8Array(await window.capturePixels(rect)) };
  });
  assert.equal(await page.locator('.preview-render iframe:visible').count(), 0);
  const { results } = await fx.send(page, [
    { toolId: 'design.image.add', input: { boardId, path: 'core/art.js', name: 'Cover' } },
    { toolId: 'design.preview.capture', input: { boardId, name: 'Album preview', screen: 'album' } },
  ], 'Put the cover and a screenshot of this app on the board.');
  assert.equal(toolOutput(results[0], 'design.image.add').name, 'Cover');
  assert.ok(!results[1].isError, JSON.stringify(results[1]));
  const board = await fx.call('design.board.open', { id, boardId });
  assert.deepEqual(board.assets.map(image => image.name).sort(), ['Album preview', 'Cover']);
  const shot = board.assets.find(image => image.name === 'Album preview');
  assert.ok(shot.width > 100 && shot.height > 100);
  proveTool(t, 'design.image.add', 'workspace');
  proveTool(t, 'design.preview.capture', 'workspace');
});

test('design.preview.capture waits for the open preview and puts its screenshot on the board', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-preview-shot-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const id = randomUUID();
  await mkdir(join(scratch, id), { recursive: true });
  await writeFile(join(scratch, id, 'app.json'), '{}');
  const { dispatch, previewShots } = bindDesignTools(scratch);
  const signal = new AbortController().signal;
  const { id: boardId } = await dispatch('design.board.create', id, { title: 'Real screens' }, signal);
  await assert.rejects(dispatch('design.preview.capture', id, { boardId }, signal), /Open the Preview tab/);

  const viewId = randomUUID();
  await dispatch('design.preview.poll', id, { viewId }, signal);
  const pending = dispatch('design.preview.capture', id, { boardId, name: 'Home' }, signal);
  let work = null;
  while (!work) {
    work = await dispatch('design.preview.poll', id, { viewId }, signal);
    if (!work) await new Promise(done => setTimeout(done, 20));
  }
  await previewShots.complete(work.requestId, viewId, Readable.from([png]), signal);
  await pending;
  assert.deepEqual((await dispatch('design.board.open', id, { boardId }, signal)).assets.map(asset => asset.name), ['Home']);
});
