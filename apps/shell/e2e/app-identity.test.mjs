import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 100_000 };
const title = 'Pantry Rescue';
const shortId = app => app.id.slice(0, 8);
const label = app => new RegExp(title + '.*' + shortId(app));
const card = (tab, app) => tab.getByRole('list', { name: 'Your apps' })
  .getByRole('listitem').filter({ has: tab.locator('a[href="/workspace?app=' + app.slug + '"]') });

async function duplicates(t) {
  const fx = await actionFixture(t, { sandbox: true });
  const create = () => fx.call('apps.create', { name: title, platform: 'react' });
  const first = await create();
  const second = await create();
  assert.notEqual(first.id, second.id);
  const apps = () => fx.call('apps.list', {});
  assert.deepEqual((await apps()).map(app => app.name), [title, title]);
  return { fx, first, second, apps };
}

test('duplicate app names carry the same stable identity in cards, Secret scope and Switch app', timeout, async t => {
  const { fx, first, second } = await duplicates(t);
  const tab = await browserTab(fx, '/apps');
  for (const app of [first, second]) {
    const row = card(tab, app);
    assert.match(await row.innerText(), label(app));
    assert.equal(await row.getByRole('link', { name: label(app) }).count(), 1);
  }
  // Exercise both pending states: before the sidebar identifies the app,
  // then with its roster ready but Secrets still waiting for metadata.
  const apps = Promise.withResolvers();
  const secrets = Promise.withResolvers();
  const held = Promise.withResolvers();
  const requests = new Set();
  await tab.route('**/api/tools/call', async route => {
    const tool = route.request().postDataJSON()?.tool;
    if (tool === 'apps.list' || tool === 'secrets.list') {
      requests.add(tool);
      if (requests.size === 2) held.resolve();
      await (tool === 'apps.list' ? apps : secrets).promise;
    }
    await route.fallback();
  });
  const scope = tab.getByRole('combobox', { name: 'Scope', exact: true });
  const switcher = tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('combobox', { name: 'Switch app' });
  const token = tab.getByRole('button', { name: 'Save token', exact: true }).first();
  try {
    await tab.goto(fx.url + '/secrets?app=' + first.id);
    const timer = setTimeout(() => held.reject(new Error('Missing held requests. Saw ' + [...requests].join(', '))), 8000);
    try { await held.promise; } finally { clearTimeout(timer); }
    await scope.waitFor();
    assert.equal(await scope.isDisabled(), true);
    assert.ok(await token.isDisabled());
    // An app's page never shows the all-apps page's wording, even before the app is known.
    assert.equal(await tab.getByText(/Save an override on the app’s Secrets page/).count(), 0);
    assert.doesNotMatch(await tab.locator('.jenzi-secrets .page-kicker').textContent(), /^Administration$/i);
    apps.resolve();
    await switcher.locator('option[value="' + first.id + '"]').waitFor({ state: 'attached' });
    assert.equal(await scope.isDisabled(), true);
    assert.match(await scope.locator('option:checked').innerText(), /loading/i);
    assert.equal(await scope.locator('option[value="' + first.id + '"]').count(), 0);
    assert.ok(await token.isDisabled());
  } finally { apps.resolve(); secrets.resolve(); }
  for (const app of [first, second]) {
    const option = 'option[value="' + app.id + '"]';
    const choice = await scope.locator(option).innerText();
    assert.match(choice, label(app));
    assert.equal(await switcher.locator(option).innerText(), choice);
  }
  assert.equal(await scope.inputValue(), 'global');
  assert.ok(await scope.isEnabled());
  assert.ok(await token.isEnabled());
  const kicker = tab.locator('.jenzi-secrets .page-kicker');
  assert.match(await kicker.textContent(), label(first));
  await switcher.selectOption(second.id);
  await tab.waitForURL(url => url.searchParams.get('app') === second.slug);
  await kicker.filter({ hasText: label(second) }).waitFor();
});

test('app pages align their headings and use the sidebar app switcher', timeout, async t => {
  const { fx, first } = await duplicates(t);
  const tab = await browserTab(fx, '/apps');
  const positions = [];
  for (const [route, title] of [['design', 'Design canvas'], ['expo', 'Expo'], ['secrets', 'Secrets']]) {
    await tab.goto(fx.url + '/' + route + '?app=' + first.id);
    await tab.getByRole('combobox', { name: 'Switch app' }).waitFor();
    const heading = tab.getByRole('heading', { name: title, exact: true, level: 1 });
    await heading.waitFor();
    const kicker = tab.locator('.jini-page-kicker, .jenzi-secrets .page-kicker');
    await kicker.filter({ hasText: label(first) }).waitFor(); // The kicker reads "App" until the app list loads.
    assert.match(await kicker.textContent(), label(first));
    assert.equal(await tab.getByRole('combobox', { name: 'App', exact: true }).isVisible(), false);
    const { x, y } = await heading.boundingBox();
    positions.push({ x, y });
  }
  assert.deepEqual(positions, [positions[0], positions[0], positions[0]]);
});

test('Move app to Trash names the selected copy, Cancel preserves both, and confirm moves only that copy', timeout, async t => {
  const { fx, first, second, apps } = await duplicates(t);
  const tab = await browserTab(fx, '/apps');
  const move = card(tab, second).getByRole('button', { name: new RegExp('Move.*Trash.*' + title + '.*' + shortId(second), 'i') });
  const dialog = tab.getByRole('alertdialog', { name: /trash/i });
  await move.click({ timeout: 10_000 });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), label(second));
  assert.doesNotMatch(await dialog.innerText(), new RegExp(shortId(first)));
  assert.equal((await apps()).length, 2);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await apps()).length, 2);
  await move.click();
  await dialog.getByRole('button', { name: /move.*trash/i }).click();
  await card(tab, second).waitFor({ state: 'detached' });
  assert.deepEqual((await apps()).map(app => app.id), [first.id]);
  assert.deepEqual((await fx.call('trash.list', {})).items.map(item => item.entityId), [second.id]);
});

test('Rename is discoverable from Apps and a blank edit explains how to correct it without changing either app', timeout, async t => {
  const { fx, first, second, apps } = await duplicates(t);
  const tab = await browserTab(fx, '/apps');
  await card(tab, second).getByRole('button', { name: /rename/i }).click({ timeout: 10_000 });
  const editor = tab.getByRole('textbox', { name: 'Rename app' });
  assert.equal(await editor.inputValue(), title, 'The display suffix must not become part of the stored name');
  await editor.fill('   ');
  await editor.press('Enter');
  await tab.getByRole('alert').filter({ hasText: /name/i }).waitFor();
  assert.deepEqual((await apps()).map(app => app.name), [title, title]);
  await editor.fill('Pantry copy');
  await editor.press('Enter');
  await editor.waitFor({ state: 'hidden' });
  await tab.goto(fx.url + '/apps');
  assert.match(await card(tab, second).innerText(), /Pantry copy/);
  assert.equal((await apps()).find(app => app.id === first.id).name, title);
  // Preserve the existing workspace breadcrumb path as well.
  await card(tab, second).getByRole('link').click();
  await tab.getByRole('heading', { name: 'Pantry copy', level: 1 }).click();
  await editor.fill('');
  await editor.press('Enter');
  await tab.getByRole('alert').filter({ hasText: /name/i }).waitFor();
  assert.equal((await apps()).find(app => app.id === second.id).name, 'Pantry copy');
});

test('approval to trash an identically named app identifies which app before the owner decides', timeout, async t => {
  const { fx, first, second, apps } = await duplicates(t);
  const turn = await fx.turn([{ toolId: 'apps.trash', input: { id: second.id } }], undefined, {
    onApproval: review => {
      assert.match(JSON.stringify(review), label(second));
      assert.doesNotMatch(JSON.stringify(review), new RegExp(shortId(first)));
      return 'deny';
    },
  });
  assert.equal(turn.approvals, 1);
  assert.equal((await apps()).length, 2);
});

test('an app chat can ask to trash its sibling, and only the owner’s approval moves it', timeout, async t => {
  const { fx, first, second, apps } = await duplicates(t);
  const ask = decision => fx.turn([{ toolId: 'apps.trash', input: { id: second.id } }], first.id, {
    onApproval: review => {
      assert.match(JSON.stringify(review), label(second));
      return decision;
    },
  });
  const denied = await ask('deny');
  assert.equal(denied.approvals, 1);
  assert.equal(denied.results[0].isError, true);
  assert.deepEqual(new Set((await apps()).map(app => app.id)), new Set([first.id, second.id]));
  assert.deepEqual((await fx.call('trash.list', {})).items, []);
  const approved = await ask('approve');
  assert.equal(approved.approvals, 1);
  assert.ok(!approved.results[0].isError, JSON.stringify(approved.results[0]));
  assert.deepEqual((await apps()).map(app => app.id), [first.id]);
  assert.deepEqual((await fx.call('trash.list', {})).items.map(item => item.entityId), [second.id]);
});

test('a failed Apps refresh retains its cards and retries in place', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  await fx.call('apps.create', { name: 'Keep this app', platform: 'react' });
  const tab = await browserTab(fx, '/apps');
  const apps = tab.getByRole('list', { name: 'Your apps' });
  const row = apps.getByRole('listitem').filter({ hasText: 'Keep this app' });
  await row.getByRole('button', { name: /rename/i }).click();
  const editor = tab.getByRole('textbox', { name: 'Rename app' });
  await editor.fill('Renamed app');
  let refused = false;
  await tab.route('**/api/tools/call', route => {
    if (refused || route.request().postDataJSON()?.tool !== 'apps.list') return route.fallback();
    refused = true;
    return route.abort();
  });
  await editor.press('Enter');
  const main = tab.getByRole('main');
  const retry = main.getByRole('button', { name: 'Try again', exact: true });
  await retry.waitFor();
  const renamed = apps.getByRole('link', { name: 'Renamed app', exact: true });
  await renamed.waitFor();
  await main.getByRole('heading', { name: 'Apps', exact: true }).waitFor();

  await fx.call('apps.create', { name: 'Created during the outage', platform: 'vue' });
  await retry.click();
  await apps.getByRole('link', { name: 'Created during the outage', exact: true }).waitFor();
  await retry.waitFor({ state: 'hidden' });
  assert.ok(await renamed.isVisible());
});

test('an app name beginning with a field-like line stays one value on the Trash approval', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const name = 'Pantry fixture\nTo: preview copy';
  const { id } = await fx.call('apps.create', { name, platform: 'react' });
  const tab = await browserTab(fx, '/chat');
  const turn = fx.send(tab, [{ toolId: 'apps.trash', input: { id } }], 'Review moving the pantry fixture to Trash.');
  void turn.catch(() => {});
  const card = tab.locator('[data-agent-element="chat-transcript"] [data-card-id]');
  await card.waitFor({ timeout: 15_000 });
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  assert.match(text, /Move Pantry fixture To: preview copy .*to Trash\?/);
  assert.equal(await card.getByText('To:', { exact: true }).count(), 0);
  assert.equal(await card.getByText('App', { exact: true }).count(), 1);
  await card.getByRole('radio', { name: 'Deny', exact: true }).click();
  await card.getByRole('button', { name: 'Continue', exact: true }).click();
  assert.match(JSON.stringify((await turn).results[0]), /denied|declined/i);
  assert.deepEqual((await fx.call('apps.list', {})).map(app => app.id), [id]);
});

test('closing the app rename form does not steal a newer focus choice', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  await fx.call('apps.create', { name: 'Focus fixture', platform: 'react' });
  const tab = await browserTab(fx, '/apps');
  await tab.getByRole('button', { name: /rename/i }).click();
  const cancel = tab.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.waitFor();
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('link', { name: 'Apps', exact: true });
  const other = await nav.elementHandle();
  assert.equal(await cancel.evaluate(async (button, link) => {
    button.focus();
    button.click();
    link.focus();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.activeElement === link;
  }, other), true, 'A delayed focus restore must respect the latest choice');
});
