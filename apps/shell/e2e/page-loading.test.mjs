import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

// The dev server sends one file per module, so a screen nobody opened must not be among them.
const screens = [
  { link: '/apps', heading: 'Apps', modules: ['/features/apps/src/react/page.tsx'] },
  { link: '/settings', heading: 'Jenzi settings', modules: ['/features/settings/src/react/index.tsx'] },
  { link: '/secrets', heading: 'Secrets', modules: ['/features/secrets/src/react/index.tsx'] },
  { link: '/trash', heading: /^Trash/, modules: ['/features/trash/src/react/index.tsx'] },
  { link: '/plugins', heading: 'Plugins', modules: ['/features/plugins/src/react/index.tsx'] },
];

test('the Dashboard loads no other screen, and each screen loads when it opens', { timeout: 120_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const first = await page('/');
  const tab = await first.context().newPage();
  const requested = [];
  const errors = [];
  tab.on('request', request => requested.push(new URL(request.url()).pathname));
  tab.on('pageerror', error => errors.push(error.message));
  const loaded = module => requested.some(path => path.endsWith(module));
  await tab.goto(new URL('/', first.url()).href);
  await tab.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }).waitFor();
  await tab.waitForLoadState('networkidle');
  assert.ok(loaded('/src/app/main.tsx'), 'the Dashboard requests were not recorded');
  assert.deepEqual(screens.flatMap(screen => screen.modules).filter(loaded), [], 'the Dashboard loaded screens it does not show');
  for (const { link, heading, modules } of screens) {
    // Open the page inside the running shell, as the sidebar does.
    await tab.evaluate(path => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); }, link);
    await tab.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor();
    assert.deepEqual(modules.filter(module => !loaded(module)), [], `${link} did not load its screen`);
  }
  assert.deepEqual(errors, []);
});
