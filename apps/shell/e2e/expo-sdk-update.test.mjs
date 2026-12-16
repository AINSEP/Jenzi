import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

for (const { platform, state } of [
  { platform: 'expo', state: 'older' },
  { platform: 'expo', state: 'incomplete' },
  { platform: 'linked', state: 'older' },
]) {
  test('Expo offers Update for an ' + state + ' ' + platform + ' SDK copy', { timeout: 90_000 }, async t => {
    useFixturePorts(t, '5760-5769');
    const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true });
    const linked = platform === 'linked';
    const { id } = await f.call('apps.create', { name: 'SDK update', platform, ...(!linked && { phoneStarter: true }) });
    if (linked) await f.call('workspace.build', { id });
    const npm = join(f.scratch, 'npm-called');
    await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(npm)}, 'unexpected npm');
process.exit(1);
`, { mode: 0o700 });
    // An empty profile already has preview cache folders. They do not count as an installation.
    const cold = await f.call('workspace.expo_offer', { id });
    assert.match(cold.html, /Download Expo/);
    assert.match(cold.html, /Download once/);

    const version = state === 'older' ? '57.0.0' : expoDependencies.expo;
    const sdk = join(f.profile, 'expo', (linked ? 'linked-sdk-' : 'sdk-') + version);
    await fakeExpoInstall(sdk, { linked, cli: 'throw new Error("No Expo launch before approval");' });
    const manifest = join(sdk, 'node_modules', 'expo', 'package.json');
    const saved = JSON.stringify({ name: 'expo', version });
    await writeFile(manifest, saved);
    if (state === 'incomplete') await rm(join(sdk, 'node_modules', 'expo-audio', 'package.json'));

    const page = await f.page('/workspace?app=' + id + '&tab=preview');
    const panel = page.locator('.expo-download-approval');
    const card = panel.frameLocator('iframe');
    if (linked) {
      await page.frameLocator('iframe[title="React web preview"]').getByRole('button', { name: 'Add task' }).waitFor();
      await panel.locator('summary').click();
    }
    await card.getByRole('button', { name: 'Cancel' }).waitFor();
    assert.match(await card.locator('body').innerText(), /Update Expo/);
    assert.equal(await card.getByRole('button', { name: /^Update\b/ }).count(), 1);
    assert.equal(await card.getByRole('button', { name: 'Download once' }).count(), 0);
    if (linked) assert.match(await panel.locator('summary').innerText(), /Update Expo for Phone/);
    await card.getByRole('button', { name: 'Cancel' }).click();
    await panel.locator('iframe').waitFor({ state: 'detached' });
    await assert.rejects(readFile(npm), { code: 'ENOENT' });
    assert.equal(await readFile(manifest, 'utf8'), saved);
  });
}
