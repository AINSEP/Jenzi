import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('opening Code reads source once and rereads it when a file changes', { timeout: 90_000 }, async t => {
  const { page, call, profile, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Source reads fixture', platform: 'react' });
  const path = join(profile, id, 'files', 'src');
  await mkdir(path, { recursive: true });
  const file = join(path, 'App.jsx');
  await writeFile(file, 'export default function App() { return "Before"; }\n');

  const tab = await page('/');
  let reads = 0;
  await tab.route('**/api/tools/call', route => {
    if (route.request().postDataJSON()?.tool === 'workspace.read_source') reads++;
    return route.fallback();
  });
  await tab.goto(url + '/workspace?app=' + id + '&tab=code');
  const editor = tab.getByRole('textbox', { name: 'Editor for src/App.jsx' });
  await editor.waitFor();
  // Let the native watcher report its initial capture and the preview's fallback timer elapse.
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.equal(reads, 1, 'Opening Code should take one source read');

  await writeFile(file, 'export default function App() { return "After"; }\n');
  await tab.waitForFunction(() => document.querySelector('textarea[aria-label="Editor for src/App.jsx"]')?.value.includes('"After"'));
  assert.equal(reads, 2, 'A new source generation should take one more read');
});
