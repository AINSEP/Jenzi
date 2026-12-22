import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { expoDependencies } from '../server/starter.ts';
import { fixtureGoModules } from './fake-expo-install.mjs';
import { unseal } from './action-fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

test('cold Expo preview never starts npm until the owner confirms the download card', { timeout: 65_000 }, async (t) => {
  const scratch = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-expo-consent-'));
  const data = join(scratch, 'profile');
  const bin = join(scratch, 'bin');
  const receipt = join(scratch, 'npm-calls');
  const expoReceipt = join(scratch, 'expo-calls');
  const port = Number(process.env.JENZI_PORT ?? 5417);
  const isolated = await sandboxShell(scratch);
  const isolatedPath = process.env.PATH;
  await mkdir(bin);
  // No network is possible through the stand-in. Its fake Expo CLI only records how it was called. It lays out
  // every pinned dependency, as Jenzi counts an install complete only then (the rule fake-expo-install.mjs follows).
  await writeFile(join(bin, 'npm'), `#!${process.execPath}\n${[
    "import * as fs from 'node:fs';",
    `fs.appendFileSync(${JSON.stringify(receipt)}, JSON.stringify(process.argv.slice(2)) + '\\n');`,
    `for (const name of ${JSON.stringify([...Object.keys(expoDependencies), ...fixtureGoModules])}) { fs.mkdirSync('node_modules/' + name, { recursive: true }); fs.writeFileSync('node_modules/' + name + '/package.json', JSON.stringify({ name, version: '0.0.0-fixture' })); }`,
    "fs.mkdirSync('node_modules/expo/bin', { recursive: true });",
    // Real Expo ships this list; Jenzi reads each Expo Go package's version from it.
    `fs.writeFileSync('node_modules/expo/bundledNativeModules.json', ${JSON.stringify(JSON.stringify(Object.fromEntries(fixtureGoModules.map(name => [name, '~1.0.0']))))});`,
    `fs.writeFileSync('node_modules/expo/bin/cli', ${JSON.stringify(`import * as fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(expoReceipt)}, JSON.stringify(process.argv.slice(2)) + '\\n');`)});`,
  ].join('\n')}\n`, { mode: 0o700 });
  process.env.PATH = `${bin}:${isolatedPath}`;
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        isolated.restore();
        await unseal(scratch);
        await rm(scratch, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data, port });
  const call = async (tool, input) => {
    const response = await fetch(`${shell.url}/api/tools/call`, { method: 'POST', headers: {
      ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json',
    }, body: JSON.stringify({ tool, input }) });
    return { status: response.status, body: await response.json() };
  };
  const { body: { id } } = await call('apps.create', { name: 'Cold Expo fixture', platform: 'expo' });
  const src = join(data, id, 'files', 'src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'App.tsx'), 'export default function App() { return null; }');
  await writeFile(join(src, 'hooks.ts'), 'export const useModel = () => null;');
  const calls = async file => (await readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  })).trim().split('\n').filter(Boolean).map(JSON.parse);
  const runs = () => calls(receipt);

  await call('workspace.build', { id });
  assert.deepEqual(await runs(), [], 'Cold workspace.build started npm before an owner decision');
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  await page.goto(`${shell.url}/live-preview?app=${id}`);
  const card = page.frameLocator('iframe[title="Expo download approval"]');
  const approve = card.getByRole('button', { name: 'Download once' });
  await approve.waitFor({ timeout: 20_000 });
  assert.equal(await card.getByText(`Expo SDK ${expoDependencies.expo}`, { exact: true }).count(), 1);
  assert.equal(await card.getByText('https://registry.npmjs.org/', { exact: true }).count(), 1);
  await card.getByRole('button', { name: 'Cancel' }).click();
  await approve.waitFor({ state: 'hidden' });
  await call('workspace.refresh_preview', { id });
  assert.deepEqual(await runs(), [], 'Cancel or a direct retry started npm');

  await page.reload();
  const answered = page.waitForResponse(response => response.url().endsWith('/api/tools/call')
    && response.request().postDataJSON()?.tool === 'workspace.expo_answer'
    && response.request().postDataJSON()?.input?.decision === 'download');
  await approve.click();
  const result = await answered;
  assert.equal(result.status(), 200, await result.text());
  // After approval the phone panel starts by itself (owner 12-10), so its button reads Stop, Show if Expo stopped, or
  // Retry if the start failed, as the stand-in Expo CLI here does.
  const show = page.getByRole('region', { name: 'Real phone preview' }).locator('button:enabled')
    .filter({ hasText: /^(?:Show phone preview|Stop phone preview|Retry)$/ }).first();
  await show.waitFor({ timeout: 15_000 });
  // One approval installs Expo, then the Expo Go packages at the versions Expo lists (two npm runs).
  assert.equal((await runs()).length, 2, 'One approval must run npm once for Expo and once for its Expo Go packages');
  assert.equal((await call('workspace.build', { id })).status, 200);
  // A Mobile app has only its phone preview: no web artifact, and no Expo web export.
  const { body: warm } = await call('workspace.preview', { id });
  assert.deepEqual([warm.artifact, warm.error, warm.needsExpoSdk], [null, undefined, undefined]);
  const warmPreview = page.waitForResponse(response => response.url().endsWith('/api/tools/call')
    && response.request().postDataJSON()?.tool === 'workspace.preview');
  await page.reload();
  const reloaded = await (await warmPreview).json();
  assert.deepEqual([reloaded.artifact, reloaded.needsExpoSdk], [null, undefined]);
  await show.waitFor({ timeout: 15_000 });
  assert.equal((await runs()).length, 2, 'Warm builds must not download or ask again');
  assert.deepEqual((await calls(expoReceipt)).filter(args => args.includes('export')), [], 'Jenzi must not export the app for the web');
});
