import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appIdPattern } from '../src/shared/contracts.ts';
import * as preview from '../server/composition/slices/preview.ts';
import { createExpoPreview } from '@jenzi/preview/server';

test('only the shell main frame can read or stop', async () => {
  const { bindMemoryHost } = await import('../composition/desktop/memory-host.ts').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/memory-host.ts')) assert.fail('No owner memory IPC host is installed');
    throw error;
  });
  const handlers = new Map();
  const mainFrame = { url: 'http://127.0.0.1:5660/apps' };
  const owner = { mainFrame, isDestroyed: () => false };
  let liveOwner = owner;
  let reads = 0;
  const stopped: string[] = [];
  const appId = '3cfd6f5e-5fa4-45f1-bac8-75d2b317ac01';
  assert.ok(appIdPattern.test(appId));
  const dispose = bindMemoryHost({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), removeHandler: channel => handlers.delete(channel) },
    origin: 'http://127.0.0.1:5660', paths: ['/apps'], ownerContents: () => liveOwner,
    async readSnapshot() { reads++; return { fixture: true }; },
    async stopPhonePreview(id) { stopped.push(id); },
  });
  const read = handlers.get('jenzi:memory:get');
  const stop = handlers.get('jenzi:memory:stop-phone');
  assert.ok(read && stop);
  const event = { sender: owner, senderFrame: mainFrame };
  for (const refused of [
    { sender: { ...owner }, senderFrame: mainFrame },
    { sender: owner, senderFrame: { ...mainFrame } },
    { sender: owner, senderFrame: null },
  ]) {
    await assert.rejects(async () => read(refused, 'invalid'), /only the Jenzi shell/i);
    await assert.rejects(async () => stop(refused, appId), /only the Jenzi shell/i);
  }
  for (const url of ['http://localhost:5660/apps', 'http://127.0.0.1:5660/live-preview']) {
    mainFrame.url = url;
    await assert.rejects(async () => read(event), /only the Jenzi shell/i);
    await assert.rejects(async () => stop(event, appId), /only the Jenzi shell/i);
  }
  mainFrame.url = 'http://127.0.0.1:5660/apps';
  await assert.rejects(async () => read(event, { panelOpen: 'yes' }), /invalid/i);
  await assert.rejects(async () => stop(event, 1234), /invalid/i);
  assert.equal(reads, 0);
  assert.deepEqual(stopped, []);
  assert.deepEqual(await read(event), { fixture: true });
  await stop(event, appId);
  assert.deepEqual(stopped, [appId]);
  liveOwner = undefined;
  await assert.rejects(async () => read(event), /only the Jenzi shell/i);
  dispose();
  assert.equal(handlers.size, 0);
});

test('stop delegates the live app ID and rejects a stale target', async () => {
  assert.equal(typeof preview.stopLivePhonePreview, 'function', 'No app-ID adapter for the live phone preview');
  const { promise: started, resolve: ready } = Promise.withResolvers<void>();
  const appId = '3cfd6f5e-5fa4-45f1-bac8-75d2b317ac01';
  const other = '947db520-6a66-40a4-9e2d-8dfd1fbc09c1';
  const metro = { pid: 4321, exitCode: null, signalCode: null };
  let tornDown = false;
  const noIo = () => assert.fail('The phone owner fixture must not start a listener');
  const { phone } = createExpoPreview('unused', 'http://127.0.0.1:5660', { bind: noIo },
    { expoAppFiles: {}, expoDependencies: { expo: 'fixture' } }, {
    linkedTemplate: 'unused', linkedWebModules: 'unused', listenTcp: noIo, serveStatic: noIo,
    enableStaticPreviewStorage: html => html, previewErrorScript: '', isAppId: id => appIdPattern.test(id),
    linkedBoard: { initialBoard: { tasks: [] }, maxTitleLength: 50, reduceBoard: noIo },
    async runPhone({ signal, onMetro, send }) {
      onMetro?.(metro);
      send('fixture');
      ready();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      tornDown = true;
    },
  });
  const running = phone.open({ id: appId, signal: new AbortController().signal, send() {},
    async prepare() { return { app: { name: 'Fixture' }, files: {} }; } });
  await started;
  assert.deepEqual(phone.liveMetro(), { appId, pid: 4321, identity: metro });
  await assert.rejects(preview.stopLivePhonePreview(phone, other), /not running/i);
  assert.equal(phone.status(appId), 'ready');
  await preview.stopLivePhonePreview(phone, appId);
  assert.equal(tornDown, true, 'Wait for the existing phone abort/cleanup to settle');
  await running;
  assert.equal(phone.liveMetro(), undefined);
  await assert.rejects(preview.stopLivePhonePreview(phone, appId), /not running/i);
  await assert.rejects(preview.stopLivePhonePreview({
    status: () => 'ready',
    async stop() { throw new Error('Native cleanup failed under /private/fixture'); },
  }, appId), /^Error: Jenzi could not stop that phone preview\.$/);
});
