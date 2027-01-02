import { expect, test, vi } from 'vitest';
import { createPreviewBuildCache } from '../src/server/build-cache.ts';

test('an SDK setup requirement does not cache an earlier artifact under the new revision', async () => {
  const setupRequired = new Error('Install the phone SDK');
  let revisionId = 'first';
  let installed = true;
  const build = vi.fn(async () => {
    if (!installed) throw setupRequired;
    return { preview: revisionId };
  });
  const cache = createPreviewBuildCache({
    signal: new AbortController().signal,
    validateApp: () => {},
    pendingWrite: () => undefined,
    readSource: async () => ({ platform: 'expo', files: {}, revision: { revisionId, generation: 1 } }),
    onChanged: () => {},
    waitForWork: work => work,
  }, {
    faces: () => ({ web: true, mobile: true }),
    build,
    assertExpoInstalled: async () => {},
    linkedPhoneInstalled: async () => true,
    isSetupRequired: (error): error is Error => error === setupRequired,
  });

  expect((await cache.readPreview('app')).artifact?.revision).toBe('first');
  revisionId = 'second';
  installed = false;
  expect(await cache.readPreview('app')).toMatchObject({ artifact: null, error: setupRequired.message,
    needsExpoSdk: true, needsExpoSdkToShow: true });
  installed = true;
  expect((await cache.readPreview('app')).artifact?.revision).toBe('second');
  expect(build).toHaveBeenCalledTimes(3);
});

test('a preview reuses its cached build without reading the asset bytes again', async () => {
  const assetBytes = { 'assets/hero.png': new Uint8Array([1]) };
  const byteReads: boolean[] = [];
  let revisionId = 'first';
  const build = vi.fn(async (..._args: unknown[]) => ({ preview: revisionId }));
  const cache = createPreviewBuildCache({
    signal: new AbortController().signal,
    validateApp: () => {},
    pendingWrite: () => undefined,
    readSource: async (_id, _signal, needsAssetBytes) => {
      const needed = needsAssetBytes?.(revisionId) ?? true;
      byteReads.push(needed);
      return { platform: 'react', files: {}, revision: { revisionId, generation: 1 }, assetBytes: needed ? assetBytes : {} };
    },
    onChanged: () => {},
    waitForWork: work => work,
  }, {
    faces: () => ({ web: true, mobile: false }),
    build,
    assertExpoInstalled: async () => {},
    linkedPhoneInstalled: async () => true,
    isSetupRequired: (_error): _error is Error => false,
  });

  const initial = await cache.readPreview('app');
  expect(initial.artifact).toMatchObject({ html: 'first', revision: 'first' });
  expect(await cache.readPreview('app')).toEqual(initial);
  revisionId = 'second';
  expect((await cache.readPreview('app')).artifact?.revision).toBe('second');
  expect((await cache.readPreview('app', { force: true })).artifact).toMatchObject({ html: 'second', revision: 'second' });
  expect(byteReads).toEqual([true, false, true, true]);
  expect(build.mock.calls.map(call => call[4])).toEqual([assetBytes, assetBytes, assetBytes]);
});

test('a failed reservation release does not replace why the preview failed', async () => {
  const cache = createPreviewBuildCache({
    signal: new AbortController().signal,
    validateApp: () => {},
    pendingWrite: () => undefined,
    readSource: async () => ({ platform: 'react', files: {}, revision: { revisionId: 'first', generation: 1 } }),
    onChanged: () => {},
    waitForWork: work => work,
  }, {
    faces: () => ({ web: true, mobile: false }),
    build: async () => ({ preview: 'first', reservation: { webUrl: '', api: '', linked: {},
      activate: async () => { throw new Error('the first failure'); },
      release: async () => { throw new Error('release failed'); } } }) as never,
    assertExpoInstalled: async () => {},
    linkedPhoneInstalled: async () => true,
    isSetupRequired: (_error): _error is Error => false,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(await cache.readPreview('app')).toMatchObject({ artifact: null, error: 'the first failure' });
    expect(cache.lastBuild('app')).toMatchObject({ ok: false, revision: 'first', error: 'the first failure' });
  }
  finally { vi.restoreAllMocks(); }
});
