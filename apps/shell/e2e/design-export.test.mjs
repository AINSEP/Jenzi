import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { openExpoWebExport } from './expo-web-export.fixture.mjs';

const heading = 'Find your next trail';
const html = '<style>body{background:#eff5ea}main{padding:38px;color:#173c2d}h1{font: bold 44px Georgia}</style><main><small>FIELD NOTES</small><h1>' + heading + '</h1><p>Keep your favorite routes close.</p></main>';

test('a design screen builds into both linked targets through the agent', { timeout: 240_000 }, async t => {
  const { url, call, page, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Trails app', platform: 'linked' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Trail guide boards' });
  const screen = await call('design.screen.add', { id, boardId, title: 'Trail Finder', frame: 'phone', html });
  const before = await call('workspace.read_source', { id });
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  tab.on('pageerror', error => t.diagnostic(String(error)));
  const inspector = tab.getByRole('complementary', { name: 'Design controls' });
  const build = inspector.getByRole('button', { name: 'Build in app', exact: true });
  await build.waitFor({ timeout: 15_000 });
  await tab.frameLocator('iframe[title="Trail Finder"]').getByRole('heading', { name: heading }).waitFor();
  await tab.screenshot({ path: resolve('ADS-memory/.local-artifacts/codex-jobs/jenzi-build-job3-evidence/design-build-in-app.png') });
  await build.click();
  await tab.waitForURL(url + '/workspace?app=' + id);
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const composer = dock.getByPlaceholder('Message Jenzi…');
  await tab.waitForFunction(() => document.querySelector('textarea[placeholder="Message Jenzi…"]')?.value.includes('Trail Finder'));
  const draft = await composer.inputValue();
  assert.ok(draft.includes('Trail guide boards') && draft.includes(boardId) && draft.includes(screen.id));
  assert.deepEqual((await call('workspace.read_source', { id })).revision, before.revision, 'Drafting must not build or send');

  // The owner asks to mount in this fixture. A regular Design draft leaves mounting optional.
  const files = [
    { path: 'apps/web/src/design/TrailFinder.tsx', content: 'export function TrailFinder(){return <main><h1>' + heading + '</h1><p>Keep your favorite routes close.</p></main>}' },
    { path: 'apps/mobile/src/design/TrailFinder.tsx', content: 'import {View, Text} from "react-native"; export function TrailFinder(){return <View><Text accessibilityRole="header">' + heading + '</Text><Text>Keep your favorite routes close.</Text></View>}' },
    { path: 'apps/web/src/App.tsx', content: 'import {TrailFinder} from "./design/TrailFinder"; export function App(){return <TrailFinder/>}' },
    { path: 'apps/mobile/src/App.tsx', content: 'import {TrailFinder} from "./design/TrailFinder"; export default function App(){return <TrailFinder/>}' },
  ];
  const steps = [
    { toolId: 'design.screen.read', input: { boardId, screenId: screen.id }, read: true },
    { toolId: 'workspace.write_files', input: { files } },
    { toolId: 'workspace.preview_status', input: {}, read: true },
  ];
  const { results } = await turn(steps, id);
  assert.ok(!results[0].isError, JSON.stringify(results[0]));
  assert.equal(results[0].structuredContent?.html, html);
  assert.ok(results[0].content.some(item => item.type === 'image' && item.mimeType === 'image/png'));
  const built = toolOutput(results[1], steps[1].toolId);
  assert.equal(built.built, true);
  assert.deepEqual(built.changed.sort(), files.map(file => file.path).sort());
  toolOutput(results[2], steps[2].toolId);
  const after = await call('workspace.read_source', { id });
  assert.equal(after.revision.generation, before.revision.generation + 1);
  for (const { path, content } of files) assert.equal(after.files[path], content);
  await tab.getByRole('button', { name: 'Close assistant', exact: true }).click();
  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  const { artifact } = await call('workspace.preview', { id });
  const expo = await openExpoWebExport(await tab.context().newPage(), url, artifact.expoUrl);
  for (const frame of [tab.frameLocator('iframe[title="React web preview"]'), expo]) {
    await frame.getByRole('heading', { name: heading }).waitFor({ timeout: 40_000 });
  }
  t.diagnostic('One write_files batch, one source revision, heading visible in React Preview and the Expo web export.');
});
