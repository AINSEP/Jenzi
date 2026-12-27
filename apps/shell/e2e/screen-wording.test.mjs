import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/wording-scratch/', import.meta.url));
// The shared library's name and developer jargon mean nothing to the person reading the screen.
const jargon = /\bJini\b|Bash and file-edit|native CLI|how long the assistant|how each launch ended/i;

test('Jenzi pages explain themselves without the library name or developer words', { timeout: 120_000 }, async t => {
  await mkdir(scratchRoot, { recursive: true });
  const repoRoot = await mkdtemp(join(scratchRoot, 'checkout-'));
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot,
    folderPicker: { available: false, pick: async () => null } } });
  const app = await fx.call('apps.create', { name: 'Wording', platform: 'react' });
  const seen = {};
  const tab = await fx.page('/observability');
  const section = tab.locator('.observability-section');
  await section.getByText('AI', { exact: true }).click();
  await tab.getByRole('region', { name: 'Tool gaps' }).waitFor();
  seen.ai = await tab.locator('main').innerText();
  await section.getByText('Errors and crashes', { exact: true }).first().click();
  await tab.getByRole('region', { name: 'Recent server errors' }).waitFor();
  seen.errors = await tab.locator('main').innerText();
  await tab.goto(fx.url + '/secrets?app=' + app.id);
  const pages = tab.getByRole('region', { name: 'Cloudflare Pages', exact: true });
  await pages.getByLabel('Account ID', { exact: true }).waitFor();
  seen.cloudflare = await pages.innerText();
  await tab.goto(fx.url + '/appearance');
  await tab.getByRole('tab', { name: 'Themes', exact: true }).click();
  await tab.getByRole('button', { name: 'What a theme needs' }).click();
  seen.guide = await tab.getByRole('dialog', { name: 'What a theme needs' }).innerText();
  const found = Object.entries(seen).flatMap(([page, text]) => text.split('\n').filter(line => jargon.test(line)).map(line => `${page}: ${line}`));
  assert.deepEqual(found, []);
});
