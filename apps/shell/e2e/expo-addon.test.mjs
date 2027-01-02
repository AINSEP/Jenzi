import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture } from './action-fixture.mjs';
import { fakeExpoInstall, fixtureGoModules } from './fake-expo-install.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

test('the phone panel names the Expo package it downloads, and the one it could not, and Retry fetches it', { timeout: 120_000 }, async t => {
  useFixturePorts(t, '5780-5789');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Camera app', platform: 'expo' });
  const sdk = join(f.profile, 'expo', 'sdk-' + expoDependencies.expo);
  // Expo's catalog lists the camera, and this SDK does not have it yet.
  await fakeExpoInstall(sdk, { cli: 'process.exit(1);' });
  await writeFile(join(sdk, 'node_modules/expo/bundledNativeModules.json'),
    JSON.stringify(Object.fromEntries([...fixtureGoModules, 'expo-camera'].map(name => [name, '~1.0.0']))));
  const hold = join(f.scratch, 'npm-hold'), online = join(f.scratch, 'npm-online'), receipt = join(f.scratch, 'npm-calls');
  await writeFile(hold, '');
  await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}
const fs = require('node:fs');
const { dependencies } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
fs.appendFileSync(${JSON.stringify(receipt)}, JSON.stringify(dependencies) + '\\n');
const timer = setInterval(() => {
  if (fs.existsSync(${JSON.stringify(hold)})) return;
  clearInterval(timer);
  if (!fs.existsSync(${JSON.stringify(online)})) { console.error('npm error code ENOTFOUND'); process.exit(1); }
  for (const name of Object.keys(dependencies)) {
    if (fs.existsSync('node_modules/' + name + '/package.json')) continue;
    fs.mkdirSync('node_modules/' + name, { recursive: true });
    fs.writeFileSync('node_modules/' + name + '/package.json', JSON.stringify({ name, version: '1.0.5' }));
  }
}, 50);
`, { mode: 0o700 });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: {
    'mobile/src/App.tsx': "import { CameraView } from 'expo-camera';\nexport default function App() { return <CameraView />; }\n" } });
  await assert.rejects(readFile(receipt), { code: 'ENOENT' }, 'Saving an import must not download by itself');

  const page = await f.page('/workspace?app=' + id + '&tab=preview');
  const panel = page.getByRole('region', { name: 'Real phone preview' });
  await panel.getByText('Downloading expo-camera for this app…').waitFor({ timeout: 30_000 });
  await rm(hold);
  await panel.getByText('Could not download expo-camera for the phone preview. Check the internet connection, then try again.').waitFor({ timeout: 15_000 });

  await writeFile(online, '');
  await panel.getByRole('button', { name: 'Retry' }).click();
  // The stand-in Expo CLI stops at once, which the panel reports in other words. Getting that far means the package is there.
  await panel.getByRole('alert').filter({ hasNotText: 'expo-camera' }).waitFor({ timeout: 30_000 });
  const copy = await readFile(sdk + '.current', 'utf8');
  assert.equal(JSON.parse(await readFile(join(f.profile, 'expo', copy, 'node_modules/expo-camera/package.json'), 'utf8')).version, '1.0.5');
});
