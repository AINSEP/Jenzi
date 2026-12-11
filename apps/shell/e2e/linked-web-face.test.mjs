import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { appFiles, expoDependencies } from '../server/starter.ts';
import { useFixturePorts } from './sandbox-shell.mjs';

const { actionFixture } = await import('./action-fixture.mjs');
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

// Owner 12-10 (option b): one React for Jenzi, its React apps and the phone, pinned to Expo's.
test('Jenzi, its React starter and the Both starter run the React that Expo pins', async () => {
  const shell = (await json('../package.json')).dependencies;
  const both = (await json('../../../examples/linked-task-list/package.json')).dependencies;
  const react = JSON.parse(appFiles['package.json']).dependencies;
  for (const [where, deps] of [['Jenzi shell', shell], ['React starter', react], ['Both starter', both]]) {
    assert.equal(deps.react, expoDependencies.react, `${where} react`);
    assert.equal(deps['react-dom'], expoDependencies.react, `${where} react-dom`);
  }
});

// The Both web face builds from Jenzi's own packages, so it may use only what Jenzi ships.
test('The Both web face imports nothing Jenzi does not ship', async () => {
  const both = (await json('../../../examples/linked-task-list/package.json')).dependencies;
  assert.equal(Object.hasOwn(both, 'lucide-react'), false, 'The Both starter must not list lucide-react');
  const app = await readFile(new URL('../../../examples/linked-task-list/web/src/App.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /from 'lucide-react'/);
});

test('A Both app builds its Web face with no Expo download, and only the phone asks for one', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Both web face without the SDK', platform: 'linked' });
  const built = await f.request('workspace.build', { id });
  assert.equal(built.ok, true, await built.clone().text());
  const view = await f.call('workspace.preview', { id });
  assert.equal(view.error, undefined, 'The Web face must not wait for the Expo SDK');
  assert.ok(view.artifact?.webUrl, 'The Web face has a preview');
  // The phone still runs from the approved Expo download, so Preview keeps offering its approval card.
  assert.equal(view.needsExpoSdk, true);
  const tab = await f.page();
  await tab.goto(view.artifact.webUrl);
  await tab.getByText('Fieldnotes', { exact: true }).first().waitFor();
  const phone = await f.request('workspace.phone_preview', { id });
  assert.equal(phone.status, 400);
  assert.match((await phone.json()).error, /approval card/);
});
