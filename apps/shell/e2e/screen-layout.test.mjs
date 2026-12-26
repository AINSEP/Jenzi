import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/layout-scratch/', import.meta.url));
// One unbroken word is the hardest name to fit.
const longName = 'Quarterlyinventoryreconciliationboardforallregionalwarehouses';
const longSecret = 'EXTREMELY_LONG_SECRET_NAME_FOR_THE_REGIONAL_WAREHOUSE_PAYMENTS_GATEWAY_WEBHOOK';

async function fixture(t) {
  await mkdir(scratchRoot, { recursive: true });
  const repoRoot = await mkdtemp(join(scratchRoot, 'checkout-'));
  return actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot,
    folderPicker: { available: false, pick: async () => null } } });
}

/** True when the element's text ends inside the box that shows it. */
const textFits = el => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect(), main = el.closest('main').getBoundingClientRect();
  return text.right <= main.right + 1;
};

test('one long name leaves row actions, headings and columns usable', { timeout: 150_000 }, async t => {
  const fx = await fixture(t);
  const app = await fx.call('apps.create', { name: longName, platform: 'react' });
  await fx.call('secrets.save', { name: longSecret, value: 'dummy-value', appId: app.id });
  const tab = await fx.page('/secrets');
  await tab.setViewportSize({ width: 1280, height: 800 });
  const table = tab.locator('.table-scroll');
  await table.getByRole('button', { name: 'Replace' }).waitFor();
  const broken = [];
  if (!await table.evaluate(el => el.scrollWidth <= el.clientWidth)) broken.push('the Secrets table runs off the page');

  await tab.goto(fx.url + '/workspace?app=' + app.id);
  const name = tab.getByRole('main').getByRole('button', { name: longName });
  await name.waitFor();
  if (!await name.evaluate(el => el.querySelector('i, svg').getBoundingClientRect().right <= el.getBoundingClientRect().right + 1)) {
    broken.push('the rename pencil is cut off');
  }

  await tab.setViewportSize({ width: 390, height: 844 });
  await tab.goto(fx.url + '/design?app=' + app.id);
  const kicker = tab.getByRole('main').locator('.jini-page-kicker').first();
  await kicker.waitFor();
  if (!await kicker.evaluate(textFits)) broken.push('the app name above the Design heading is clipped');
  await tab.goto(fx.url + '/expo?app=' + app.id);
  const none = tab.locator('.expo-page-none');
  await none.waitFor();
  if (!await none.evaluate(textFits)) broken.push('the Expo sentence is clipped');

  await fx.call('apps.delete', { id: app.id });
  await tab.goto(fx.url + '/trash');
  const kind = tab.getByRole('main').getByRole('columnheader', { name: /Kind/ });
  await kind.waitFor();
  if (await kind.evaluate(el => el.getBoundingClientRect().width) < 40) broken.push('the Trash columns collapse to a letter a line');
  assert.deepEqual(broken, []);
});

test('Settings cards are evenly spaced', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const tab = await fx.page('/settings?tab=agents');
  await tab.getByRole('button', { name: 'Lock local access', exact: true }).waitFor();
  await tab.getByRole('tabpanel').locator('.jini-settings-execution').waitFor();
  const gaps = await tab.locator('.jenzi-settings-body > *').evaluateAll(cards => cards.slice(1).map((card, index) =>
    Math.round(card.getBoundingClientRect().top - cards[index].getBoundingClientRect().bottom)));
  assert.equal(new Set(gaps).size, 1, 'Gaps between cards: ' + gaps.join(', '));
  assert.ok(gaps[0] > 0);
});
