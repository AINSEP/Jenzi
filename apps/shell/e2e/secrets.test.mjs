import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindSecrets } from '../server/composition/slices/secrets.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('Secrets uses white cards and unfilled-looking fields with hairline borders in light mode', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  const { page } = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await page('/secrets');
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.getByRole('heading', { name: 'Secrets', exact: true }).waitFor();
  const stage = process.env.JENZI_UI_POLISH_STATE;
  if (scratchRoot && stage) await tab.screenshot({ path: join(scratchRoot, stage + '-secrets.png') });
  const vault = tab.getByRole('form', { name: 'Custom secret', exact: true });
  const actual = [];
  for (const [name, element] of [['card', vault], ...['Scope', 'Secret name', 'Secret value'].map(label =>
    [label, vault.getByLabel(label, { exact: true })])]) {
    actual.push(await element.evaluate((node, name) => {
      const style = getComputedStyle(node);
      return [name, style.backgroundColor, style.borderTopWidth, style.borderTopStyle, style.borderTopColor !== style.backgroundColor];
    }, name));
  }
  assert.deepEqual(actual, ['card', 'Scope', 'Secret name', 'Secret value'].map(label =>
    [label, 'rgb(255, 255, 255)', '1px', 'solid', true]), 'Secrets card and all form fields must use white fills and visible hairlines');
});

test('Secrets offers the GitHub and Expo tokens with how-to-get-it help, saved once for Jenzi', { timeout: 120_000 }, async t => {
  const { page, profile } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const tab = await page('/secrets');
  for (const [title, href] of [['GitHub token', 'https://github.com/settings/personal-access-tokens/new'],
    ['Expo access token', 'https://expo.dev/settings/access-tokens'],
    ['GitHub Pages token', 'https://github.com/settings/personal-access-tokens/new'],
    ['Cloudflare API token', 'https://dash.cloudflare.com/profile/api-tokens']]) {
    const card = tab.locator('.jenzi-secret-tokens section').filter({ has: tab.getByRole('heading', { name: title, exact: true }) });
    await card.waitFor();
    await card.locator('summary').click();
    assert.equal(await card.locator('a[target="_blank"]').getAttribute('href'), href);
    assert.match(await card.innerText(), /Not saved yet/);
  }
  const value = 'github_pat_fixture_value_5c2e';
  const save = tab.getByRole('button', { name: 'Save token', exact: true }).first();
  assert.match(await save.getAttribute('class'), /jini-btn-secondary/, 'no primary action before a value is typed');
  await tab.getByLabel('GitHub token', { exact: true }).fill(value);
  assert.match(await save.getAttribute('class'), /jini-btn-primary/);
  await tab.getByRole('button', { name: 'Save token', exact: true }).first().click();
  await tab.getByRole('button', { name: 'Replace token', exact: true }).waitFor();
  assert.ok(!(await tab.content()).includes(value), 'The saved token must never be shown again');
  assert.ok(!(await readFile(join(profile, 'secrets.json'), 'utf8')).includes(value), 'The token must be stored sealed');
});

test('Secrets are write-only in the UI, scoped to app or project and require agent approval to delete', { timeout: 120_000 }, async t => {
  const { page, call, profile, send } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Secret fixture', platform: 'react' });
  const tab = await page('/secrets');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.getByRole('link', { name: 'Dashboard' }).waitFor();
  // The page's code loads on demand, so the navigation is on screen before the vault is.
  await tab.getByRole('heading', { name: 'Secrets', exact: true }).waitFor();
  assert.equal(await tab.getByRole('heading', { name: 'Secrets', exact: true }).count(), 1, 'The Secrets route does not render the vault');
  const field = tab.getByLabel('Secret value', { exact: true });
  assert.equal(await field.getAttribute('type'), 'password');
  const eye = tab.getByRole('button', { name: 'Show Secret value', exact: true });
  assert.equal(await eye.evaluate(element => getComputedStyle(element).position), 'absolute',
    'The Jini reveal control must sit inside the password field, using Tovu’s field style');
  const first = 'fixture-private-value-91bd';
  const second = 'fixture-replacement-value-a7c2';
  async function save(name, value) {
    await tab.getByLabel('Secret name', { exact: true }).fill(name);
    await tab.getByLabel('Secret value', { exact: true }).fill(value);
    await tab.getByRole('button', { name: 'Save secret', exact: true }).click();
  }
  await tab.getByLabel('Scope', { exact: true }).selectOption({ label: 'Jenzi (all projects)' });
  await tab.getByRole('button', { name: 'Add value', exact: true }).click();
  await tab.getByLabel('Field name 1', { exact: true }).fill('region');
  await tab.getByLabel('Field value 1', { exact: true }).fill('extra-private-91bd');
  await tab.getByRole('button', { name: 'Add value', exact: true }).click();
  await tab.getByLabel('Field name 2', { exact: true }).fill('discarded');
  await tab.getByLabel('Field value 2', { exact: true }).fill('fixture-discarded-value');
  await tab.getByRole('button', { name: 'Remove last value', exact: true }).click();
  await tab.getByLabel('Field name 2', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await tab.getByLabel('Field value 1', { exact: true }).inputValue(), 'extra-private-91bd');
  await save('BUILD_TOKEN', first);
  const entry = tab.getByRole('row', { name: /BUILD_TOKEN/ });
  await entry.waitFor();
  await entry.getByRole('button', { name: 'Replace' }).click();
  await tab.getByLabel('Secret value', { exact: true }).fill(second);
  await tab.getByRole('button', { name: 'Save secret', exact: true }).click();
  await tab.getByLabel('Secret name', { exact: true }).waitFor();
  await tab.getByLabel('Scope', { exact: true }).selectOption(id);
  await save('PROJECT_TOKEN', first);
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).waitFor();
  await tab.reload();
  await entry.waitFor();
  assert.match(await entry.innerText(), /••••/);
  for (const raw of [first, second, 'extra-private-91bd']) {
    assert.ok(!(await tab.locator('body').innerText()).includes(raw));
    assert.ok(!JSON.stringify(await call('secrets.list', {})).includes(raw));
    assert.ok(!(await readFile(join(profile, 'secrets.json'), 'utf8')).includes(raw));
  }
  const resolver = bindSecrets(profile, () => call('apps.list', {}));
  assert.equal(await resolver.openForTool({ name: 'BUILD_TOKEN' }), second);
  assert.equal(await resolver.openForTool({ name: 'BUILD_TOKEN', field: 'region' }), 'extra-private-91bd');
  assert.equal(await resolver.openForTool({ name: 'BUILD_TOKEN', field: 'discarded' }), undefined);
  assert.equal(await resolver.openForTool({ appId: id, name: 'PROJECT_TOKEN' }), first);
  assert.equal(await resolver.openForTool({ name: 'PROJECT_TOKEN' }), undefined);
  const read = await send(tab, [{ toolId: 'secrets.list', input: {}, read: true }]);
  for (const raw of [first, second, 'extra-private-91bd']) assert.ok(!JSON.stringify(read).includes(raw), 'Secret values must not enter tool responses or chat events');
  const [{ id: secretId }] = (await call('secrets.list', {})).filter(row => row.name === 'BUILD_TOKEN');
  const turn = send(tab, [{ toolId: 'secrets.delete', input: { id: secretId } }]);
  void turn.catch(() => {});
  const card = approvalCard(tab);
  await card.waitFor();
  assert.equal((await call('secrets.list', {})).some(row => row.id === secretId), true);
  await answerApproval(tab, 'Allow once');
  toolOutput((await turn).results[0], 'secrets.delete');
  assert.equal((await call('secrets.list', {})).some(row => row.id === secretId), false);
  await tab.getByRole('row', { name: /BUILD_TOKEN/ }).waitFor({ state: 'detached' });
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).waitFor();
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'secrets.png') });
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).getByRole('button', { name: /Delete.*PROJECT_TOKEN.*Secret fixture/ }).click();
  await tab.getByRole('alertdialog', { name: /Delete.*PROJECT_TOKEN/ }).getByRole('button', { name: 'Delete', exact: true }).click();
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).waitFor({ state: 'detached' });
  assert.deepEqual(await call('secrets.list', {}), []);
});

test('every chat lists all saved secret metadata and never a value', { timeout: 120_000 }, async t => {
  const { page, call, send } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const first = await call('apps.create', { name: 'First secret project', platform: 'react' });
  const second = await call('apps.create', { name: 'Second secret project', platform: 'react' });
  const value = 'scope-fixture-value-never-returned';
  await call('secrets.save', { name: 'GLOBAL_TOKEN', value });
  await call('secrets.save', { name: 'FIRST_TOKEN', appId: first.id, value });
  await call('secrets.save', { name: 'SECOND_TOKEN', appId: second.id, value });
  const metadata = (rows) => rows.map(({ name, appId }) => [name, appId ?? null]).sort(([a], [b]) => a.localeCompare(b));
  const all = [['FIRST_TOKEN', first.id], ['GLOBAL_TOKEN', null], ['SECOND_TOKEN', second.id]];
  assert.deepEqual(metadata(await call('secrets.list', {})), all, 'The owner vault shows all active project metadata');

  for (const [label, route] of [
    ['global chat', '/agent-chat'],
    ['first workspace', '/workspace?app=' + first.id],
    ['second workspace', '/workspace?app=' + second.id],
  ]) {
    await t.test(label, async () => {
      const tab = await page(route);
      try {
        if (route.startsWith('/workspace')) await tab.getByRole('heading', { name: route.endsWith(first.id) ? first.name : second.name, exact: true }).waitFor();
        const read = await send(tab, [{ toolId: 'secrets.list', input: {}, read: true }]);
        assert.ok(!JSON.stringify(read).includes(value));
        assert.deepEqual(metadata(toolOutput(read.results[0], 'secrets.list')), all, `${label} should see every saved name and scope`);
      } finally { await tab.context().close(); }
    });
  }
});

test('another app or the global chat can ask to delete an app’s secret, and only approval deletes it', { timeout: 120_000 }, async t => {
  const { call, turn } = await actionFixture(t, { sandbox: true });
  const app = await call('apps.create', { name: 'Secret owner', platform: 'react' });
  const other = await call('apps.create', { name: 'Other project', platform: 'react' });
  const value = 'private-scope-fixture';
  const saved = await call('secrets.save', { name: 'SIBLING_ONLY', appId: app.id, value });
  const ask = async (id, decision) => {
    const result = await turn([{ toolId: 'secrets.delete', input: { id: saved.id } }], id, { onApproval: review => {
      assert.ok(JSON.stringify(review).includes('Secret owner'), 'The card names the app that owns the secret');
      assert.ok(!JSON.stringify(review).includes(value));
      return decision;
    } });
    assert.equal(result.approvals, 1);
    assert.ok(!JSON.stringify(result).includes(value));
    return result;
  };
  for (const id of [other.id, undefined]) {
    assert.ok((await ask(id, 'deny')).results[0].isError);
    assert.deepEqual(await call('secrets.list', {}), [saved]);
  }
  toolOutput((await ask(other.id, 'approve')).results[0], 'secrets.delete');
  assert.deepEqual(await call('secrets.list', {}), []);
});
