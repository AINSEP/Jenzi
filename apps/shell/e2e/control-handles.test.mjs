import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveHandleSelector } from '@jini-ai/core/agent-handles';
import { actionFixture } from './action-fixture.mjs';

async function byHandle(control, missing) {
  const handle = await control.getAttribute('data-agent-element');
  if (!handle) {
    missing.push(await control.ariaSnapshot());
    return;
  }
  const target = control.page().locator(resolveHandleSelector({ handle }));
  assert.equal(await target.count(), 1, handle);
  return target;
}

async function chooseEach(main, missing) {
  const choices = main.getByRole('radio');
  await choices.first().waitFor();
  for (const choice of await choices.all()) {
    const target = await byHandle(choice, missing);
    if (!target) continue;
    await target.press('Space');
    await choice.page().waitForFunction(input => input.checked, await choice.elementHandle());
  }
}

test('published handles select platform and appearance choices and open the intended app', { timeout: 180_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  await fx.call('apps.create', { name: 'Other project', platform: 'react' });
  const app = await fx.call('apps.create', { name: 'Selected project', platform: 'react' });
  const page = await fx.page('/apps');
  const main = page.getByRole('main');
  const missing = [];
  await main.getByRole('button', { name: 'New app' }).click();
  await chooseEach(main, missing);
  await main.getByRole('button', { name: 'Cancel' }).click();
  for (const route of ['/apps', '/']) {
    if (route === '/') await page.goto(fx.url + route);
    const link = main.getByRole('link', { name: /^Selected project/ });
    const target = await byHandle(link, missing);
    if (!target) continue;
    await target.click();
    await page.waitForURL(url => url.pathname === '/workspace' && [app.id, app.slug].includes(url.searchParams.get('app')));
    await main.getByRole('heading', { name: app.name, exact: true }).waitFor();
  }

  await page.goto(fx.url + '/appearance');
  await chooseEach(main, missing);
  await main.getByRole('tab', { name: 'Themes', exact: true }).click();
  await chooseEach(main, missing);
  assert.deepEqual(missing, []);
});

test('the agent can address dashboard, history, empty project and settings actions', { timeout: 180_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const page = await fx.page('/');
  const main = page.getByRole('main');
  const missing = [];
  async function activate(control) {
    const target = await byHandle(control, missing);
    await (target ?? control).click();
  }
  const apps = () => main.getByRole('button', { name: 'New app', exact: true }).waitFor();
  const dashboard = main.getByRole('heading', { name: 'Dashboard', exact: true });
  await activate(main.getByRole('link', { name: /^Vibe coding/ }));
  await apps();
  await activate(page.getByRole('button', { name: 'Go back' }));
  await dashboard.waitFor();
  await activate(page.getByRole('button', { name: 'Go forward' }));
  await apps();
  await page.keyboard.press('Control+[');
  await dashboard.waitFor();
  await activate(main.getByRole('link', { name: 'View all apps' }));
  await apps();
  await page.keyboard.press('Control+[');
  await dashboard.waitFor();
  await activate(main.getByRole('button', { name: /^Agent chat/ }));
  await page.getByRole('complementary', { name: 'Assistant' }).waitFor();

  for (const route of ['/workspace', '/expo']) {
    await page.goto(fx.url + route);
    await activate(main.getByRole('link', { name: 'Go to Apps' }));
    await apps();
  }
  await page.goto(fx.url + '/settings?tab=about');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await activate(main.getByRole('button', { name: 'Copy version' }));
  await main.getByText('Version copied', { exact: true }).waitFor();
  await main.getByRole('tab', { name: 'User interface' }).click();
  await activate(main.getByRole('link', { name: 'Open Appearance' }));
  await main.getByRole('tab', { name: 'Themes', exact: true }).waitFor();
  assert.deepEqual(missing, []);
});
