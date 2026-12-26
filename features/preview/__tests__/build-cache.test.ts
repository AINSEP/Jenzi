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
  expect(await cache.readPreview('app')).toMatchObject({ artifact: null, needsExpoSdk: true });
  installed = true;
  expect((await cache.readPreview('app')).artifact?.revision).toBe('second');
  expect(build).toHaveBeenCalledTimes(3);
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
  try { expect(await cache.readPreview('app')).toMatchObject({ error: 'the first failure' }); }
  finally { vi.restoreAllMocks(); }
});
