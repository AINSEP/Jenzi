import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';
import { startShell } from '../server/start.mjs';
import { stageSdk } from './fixtures/phone-sdk.mjs';

// The Both starter as it was before slice 2 (packages/core, apps/web, apps/mobile), byte for byte
// from commit 70284bd, so its pinned files match the legacy digests.
const legacyFiles = JSON.parse(gunzipSync(await readFile(new URL('./fixtures/linked-legacy-layout.json.gz', import.meta.url))).toString('utf8'));

// Spec web-mobile-both: Both apps made before the core/ web/ mobile/ layout keep building unchanged.
test('a Both app made from the old packages/core layout still builds its web face, takes edits, and shows a phone QR', { timeout: 240_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-linked-legacy-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unsealDirs({ root: profileGuidance({ profile: data }) });
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  // Legacy layouts also run Metro from the shared SDK. Keep the pinned starter unchanged.
  await stageSdk(data);
  process.env.JENZI_SHELL_DATA_DIR = data;
  shell = await startShell();
  const call = async (tool, input) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 1200));
    return body;
  };
  const { id } = await call('apps.create', { name: 'Old fieldnotes', platform: 'linked' });
  // Turn the new app into one made before slice 2: same files an older Jenzi wrote, before any edit.
  const files = join(data, id, 'files');
  assert.ok((await stat(join(files, 'core/logic.ts'))).isFile(), 'the new app should start in the core/ layout');
  await rm(files, { recursive: true, force: true });
  for (const [path, content] of Object.entries(legacyFiles)) {
    await mkdir(dirname(join(files, path)), { recursive: true });
    await writeFile(join(files, path), content);
  }

  const source = await call('workspace.read_source', { id });
  assert.ok(source.files['packages/core/logic.ts'] && source.files['apps/web/src/App.tsx'] && source.files['apps/mobile/src/App.tsx']);
  assert.equal(source.files['core/logic.ts'], undefined);
  const ready = await call('workspace.preview', { id });
  assert.ok(ready.artifact?.webUrl, 'the old layout web face should build: ' + JSON.stringify(ready).slice(0, 900));

  // Edits keep landing at the old paths.
  const logic = source.files['packages/core/logic.ts'];
  const edited = logic.replace(/\n?$/, '\nexport const legacyMarker = "still-builds";\n');
  await call('workspace.write_files', { id, revision: source.revision, files: { 'packages/core/logic.ts': edited } });
  const rebuilt = await call('workspace.preview', { id });
  assert.ok(rebuilt.artifact?.webUrl && rebuilt.artifact.revision !== ready.artifact.revision, JSON.stringify(rebuilt).slice(0, 900));

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1180, height: 1020 } });
  await bindShellSession(page.context(), shell);
  await page.goto(shell.url + '/live-preview?app=' + id);
  const web = page.frameLocator('iframe[title="React web preview"]');
  await web.getByRole('heading', { name: /Small steps/ }).waitFor({ timeout: 70_000 });
  // The phone QR appears only after the Android and iPhone bundles compile from apps/mobile.
  await page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Phone', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Real phone preview' });
  const failure = panel.getByRole('alert');
  await Promise.race([
    page.getByRole('img', { name: 'Phone preview QR code' }).waitFor({ timeout: 90_000 }),
    failure.waitFor({ timeout: 90_000 }).then(async () => assert.fail('old layout phone build failed: ' + await failure.textContent())),
  ]);
});
