import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bindDesignTools } from '../server/composition/slices/trash.ts';

test('Design storage refuses redirected paths and checkout profiles', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-design-storage-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const dataDir = join(scratch, 'profile');
  const outside = join(scratch, 'empty-sibling');
  await mkdir(outside);
  const app = () => join(dataDir, randomUUID());
  async function provision(path) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'app.json'), '{}');
  }
  const regular = app();
  await provision(regular);
  const id = regular.split('/').at(-1);
  const { dispatch, assets } = bindDesignTools(dataDir);
  const signal = new AbortController().signal;
  const run = (tool, input, appId = id) => dispatch(tool, appId, input, signal);
  const { id: boardId } = await run('design.board.create', { title: 'Storage boundary' });
  const html = '<h1>Preview</h1><!--' + 'x'.repeat(100_000) + '-->';
  const screen = await run('design.screen.add', { boardId, title: 'Preview', frame: 'phone', html });
  assert.equal(screen.html, html);
  await run('design.screen.measure', { boardId, screenId: screen.id, revision: screen.revision, contentHeight: 1200 });
  assert.equal((await run('design.board.open', { boardId })).screens[0].contentHeight, 1200);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=', 'base64');
  const asset = await assets.add(id, boardId, 'reference.png', Readable.from([png]), signal);
  assert.deepEqual((await assets.read(id, boardId, asset.id)).bytes, png);

  // Empty, disposable destinations make these checks about the path guard,
  // not about reading or writing any payload outside Design.
  const appAlias = app();
  await symlink(outside, appAlias, 'dir');
  const redirected = app();
  await provision(redirected);
  await symlink(outside, join(redirected, 'design'), 'dir');
  const boards = join(regular, 'design', 'boards');
  const absent = join(outside, 'absent');
  const linkedBoard = randomUUID();
  await symlink(absent, join(boards, linkedBoard + '.json'), 'file');
  const reference = join(boards, boardId + '.assets', asset.id + '.png');
  await rm(reference);
  await symlink(absent, reference, 'file');
  const checkout = fileURLToPath(new URL('../../../', import.meta.url));
  const insideCheckout = bindDesignTools(checkout);

  const scenarios = [
    ['app directory', () => run('design.board.list', {}, appAlias.split('/').at(-1))],
    ['design directory', () => run('design.board.list', {}, redirected.split('/').at(-1))],
    ['board file', () => run('design.board.open', { boardId: linkedBoard })],
    ['reference file', () => assets.read(id, boardId, asset.id)],
    ['checkout profile', () => insideCheckout.dispatch('design.board.list', id, {}, signal)],
  ];
  const statuses = await Promise.allSettled(scenarios.map(([, check]) => check()));
  assert.deepEqual(statuses.map((result, i) => [scenarios[i][0], result.status === 'fulfilled' ? 'allowed' : result.reason.message]),
    scenarios.map(([label]) => [label, 'Design storage must be inside the app’s Design folder and outside the checkout.']));
});
