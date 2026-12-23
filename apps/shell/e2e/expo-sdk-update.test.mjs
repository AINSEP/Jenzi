import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture } from './action-fixture.mjs';
import { fakeExpoInstall, fixtureGoModules } from './fake-expo-install.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

test('a failed Expo update shows why, leaves the earlier copy alone, and waits for Try again', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'SDK update', platform: 'expo', phoneStarter: true });
  const receipt = join(f.scratch, 'npm-calls');
  const online = join(f.scratch, 'npm-online');
  // The stand-in fails until the marker file exists, then lays out what a real install would leave.
  await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(receipt)}, 'run\\n');
if (!fs.existsSync(${JSON.stringify(online)})) { console.error('registry unreachable'); process.exit(1); }
for (const name of ${JSON.stringify([...Object.keys(expoDependencies), ...fixtureGoModules])}) {
  fs.mkdirSync('node_modules/' + name, { recursive: true });
  fs.writeFileSync('node_modules/' + name + '/package.json', JSON.stringify({ name, version: '0.0.0-fixture' }));
}
fs.mkdirSync('node_modules/expo/bin', { recursive: true });
fs.writeFileSync('node_modules/expo/bundledNativeModules.json', ${JSON.stringify(JSON.stringify(Object.fromEntries(fixtureGoModules.map(name => [name, '~1.0.0']))))});
fs.writeFileSync('node_modules/expo/bin/cli', '');
`, { mode: 0o700 });
  const runs = async () => (await readFile(receipt, 'utf8')).trim().split('\n').length;
  // An incomplete copy at the pinned version is what a new install would replace, so it must survive a failure.
  const sdk = join(f.profile, 'expo', 'sdk-' + expoDependencies.expo);
  await fakeExpoInstall(sdk, { cli: 'throw new Error("This copy is incomplete");' });
  const manifest = join(sdk, 'node_modules', 'expo', 'package.json');
  const saved = await readFile(manifest, 'utf8');
  await rm(join(sdk, 'node_modules', 'expo-audio', 'package.json'));

  const page = await f.page('/workspace?app=' + id + '&tab=preview');
  const failure = page.locator('.expo-download');
  const again = failure.getByRole('button', { name: 'Try again' });
  await again.waitFor();
  assert.match(await failure.innerText(), /earlier copy was left as it was/);
  assert.equal(await readFile(manifest, 'utf8'), saved);
  assert.equal(await runs(), 1);
  // Opening the page again shows the same failure and does not start over.
  await page.reload();
  await again.waitFor();
  assert.equal(await runs(), 1, 'A failed download restarted without Try again');

  await writeFile(online, '');
  await again.click();
  await failure.waitFor({ state: 'detached', timeout: 30_000 });
  assert.equal(await runs(), 3, 'Try again runs npm once for Expo and once for its Expo Go packages');
});
