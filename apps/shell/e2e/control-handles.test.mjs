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
