import { expect, it } from 'vitest';
import { createPreviewBuildCache } from '../src/server/build-cache.ts';

it('checks the mobile SDK separately and retains each good revision when the other face fails', async () => {
  const signal = new AbortController().signal;
  const files = { 'mobile/src/App.tsx': 'phone' };
  const revision = { generation: 1, revisionId: 'good' };
  const cache = createPreviewBuildCache({
    signal, validateApp() {}, pendingWrite: () => undefined, onChanged() {},
    waitForWork: work => work,
    readSource: async () => ({ files, platform: 'expo', revision }),
  }, {
    faces: () => ({ mobile: true, web: true }),
    build: async () => ({ preview: 'web' }),
    assertExpoInstalled: async () => { throw new Error('SDK missing'); },
    linkedPhoneInstalled: async () => true,
    isSetupRequired: (error): error is Error => error instanceof Error && error.message === 'SDK missing',
  });
  expect(await cache.readPreview('a')).toMatchObject({ artifact: { html: 'web' }, needsExpoSdk: true });
  cache.rememberPhone('a', revision.revisionId, files);
  cache.rememberBuildFailure('a', 'broken', new Error('bundle failed'), 'mobile');
  expect(cache.lastBuild('a', 'mobile')).toMatchObject({ ok: false, revision: 'broken' });
  expect(cache.lastBuild('a', 'web')).toEqual({ ok: true, revision: 'good' });
  cache.rememberBuildFailure('a', 'broken', new Error('web failed'));
  expect(cache.lastPhone('a')).toEqual({ revision: 'good', files });
  expect(cache.lastPhone('b')).toBeUndefined();
  cache.evict('a');
  expect(cache.lastPhone('a')).toBeUndefined();
});
