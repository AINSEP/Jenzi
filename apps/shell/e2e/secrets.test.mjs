import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSecrets } from '../server/secrets.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('Secrets are write-only in the UI, scoped to app or project and require agent approval to delete', { timeout: 120_000 }, async t => {
  const { page, call, profile, send } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Secret fixture', platform: 'react' });
  const tab = await page('/secrets');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.getByRole('link', { name: 'Dashboard' }).waitFor();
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
  for (const raw of [first, second]) {
    assert.ok(!(await tab.locator('body').innerText()).includes(raw));
    assert.ok(!JSON.stringify(await call('secrets.list', {})).includes(raw));
    assert.ok(!(await readFile(join(profile, 'secrets.json'), 'utf8')).includes(raw));
  }
  const resolver = createSecrets(profile, () => call('apps.list', {}));
  assert.equal(await resolver.openForTool({ name: 'BUILD_TOKEN' }), second);
  assert.equal(await resolver.openForTool({ appId: id, name: 'PROJECT_TOKEN' }), first);
  assert.equal(await resolver.openForTool({ name: 'PROJECT_TOKEN' }), undefined);
  const read = await send(tab, [{ toolId: 'secrets.list', input: {}, read: true }]);
  for (const raw of [first, second]) assert.ok(!JSON.stringify(read).includes(raw), 'Secret values must not enter tool responses or chat events');
  const [{ id: secretId }] = (await call('secrets.list', {})).filter(row => row.name === 'BUILD_TOKEN');
  const turn = send(tab, [{ toolId: 'secrets.delete', input: { id: secretId } }]);
  void turn.catch(() => {});
  const card = tab.getByRole('dialog', { name: 'Confirm action' });
  await card.waitFor();
  assert.equal((await call('secrets.list', {})).some(row => row.id === secretId), true);
  await tab.frameLocator('iframe[title="Confirm action"]').getByRole('button', { name: 'Allow once' }).click();
  toolOutput((await turn).results[0], 'secrets.delete');
  assert.equal((await call('secrets.list', {})).some(row => row.id === secretId), false);
  await tab.getByRole('row', { name: /BUILD_TOKEN/ }).waitFor({ state: 'detached' });
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).waitFor();
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'secrets.png') });
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).getByRole('button', { name: 'Delete', exact: true }).click();
  await tab.getByRole('row', { name: /PROJECT_TOKEN/ }).waitFor({ state: 'detached' });
  assert.deepEqual(await call('secrets.list', {}), []);
});
