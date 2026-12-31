import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { openAppMedia } from '../server/app-media.ts';
import { actionFixture } from './action-fixture.mjs';

test('Media returns a version that still works after reopening a file edited out of field order', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'media-details-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = randomUUID();
  await mkdir(join(profile, app));
  const library = await openAppMedia(profile, app);
  const id = '雪.txt';
  const upload = { filename: id, dataBase64: Buffer.from('Snow').toString('base64') };
  await library.write({ operation: 'upload', upload, patch: { credit: 'Studio' } });
  const edited = await library.write({ operation: 'update', id, patch: { alt: 'Winter' } });
  const reopened = await openAppMedia(profile, app);
  const [listed] = await reopened.list();
  assert.equal(listed.version, edited.version);
  const next = await reopened.write({ operation: 'update', id, patch: { title: 'Frost', expectedVersion: edited.version } });
  assert.equal(next.credit, 'Studio');
  assert.equal(next.alt, 'Winter');
  assert.equal(next.title, 'Frost');
  assert.notEqual(next.version, edited.version);
  await assert.rejects(library.write({ operation: 'update', id, patch: { title: 'Old', expectedVersion: edited.version } }),
    /file changed/);
  assert.deepEqual(await library.list(), [next]);
});

test('invalid app IDs give actionable errors when opening, renaming or rebuilding a workspace', async t => {
  const { request } = await actionFixture(t, { sandbox: true });
  const tools = ['apps.rename', 'workspace.read', 'workspace.read_source', 'workspace.preview', 'workspace.build', 'workspace.refresh_preview'];
  const cases = await Promise.all(['', '雪 & Fern'].map(async id => {
    const errors = await Promise.all(tools.map(async tool => {
      const response = await request(tool, { id, name: 'Winter' });
      return [tool, response.status, (await response.json()).error];
    }));
    return errors;
  }));
  assert.deepEqual(cases, cases.map(() => tools.map(tool => [tool, 400, 'Invalid app ID.'])));
});

test('Ship distinguishes a missing app from one with an unsupported platform', async t => {
  const { call, request } = await actionFixture(t, { sandbox: true });
  const { id } = await call('apps.create', { name: 'Archived source', platform: 'react' });
  await call('apps.delete', { id });
  const operations = ['shipping.download', 'shipping.connections', 'shipping.publish_status'];
  const errors = await Promise.all(operations.map(async tool => {
    const response = await request(tool, { id });
    const { error } = await response.json();
    return [response.status, error];
  }));
  assert.deepEqual(errors, operations.map(() => [400, 'App not found.']));
});

test('missing plugins give the same explanation in the assistant and on the Plugins pages', async t => {
  const { request, turn } = await actionFixture(t, { sandbox: true });
  const input = { id: 'missing-example' };
  const tools = ['agent_plugins.disable', 'agent_plugins.enable', 'plugins.disable', 'plugins.enable'];
  const expected = await Promise.all(tools.map(async tool => {
    const response = await request(tool, input);
    const { error } = await response.json();
    assert.match(error, /missing-example/);
    return error;
  }));
  const { results } = await turn(tools.map(toolId => ({ toolId, input })));
  assert.deepEqual(results.map(result => result.content[0].text), expected);
});

test('stale requests cannot rename or read an app moved to Trash', async t => {
  const { call, request } = await actionFixture(t, { sandbox: true });
  const app = await call('apps.create', { name: 'Weekend notes', platform: 'vue' });
  const { id } = app;
  const { revision, files } = await call('workspace.read_source', { id });
  const path = 'src/main.js';
  assert.ok(files[path]);
  await call('apps.delete', { id });
  const errors = await Promise.all(['apps.rename', 'workspace.read', 'workspace.read_source', 'workspace.save_file'].map(async tool => {
    const response = await request(tool, { id, name: 'Sunday', path, content: files[path] + '\n', revision });
    return [tool, response.status, (await response.json()).error];
  }));
  await call('trash.restore', { items: [{ entityType: 'App', entityId: id }] });
  const restored = (await call('apps.list', {})).find(row => row.id === id);
  assert.equal(restored?.name, app.name);
  assert.deepEqual(errors, [
    ['apps.rename', 400, 'App not found.'],
    ['workspace.read', 400, 'App not found.'],
    ['workspace.read_source', 400, 'App not found.'],
    ['workspace.save_file', 400, 'App not found.'],
  ]);
});
