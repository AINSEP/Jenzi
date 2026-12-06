import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test("agent reads the running Preview's runtime error without rebuilding", { timeout: 145_000 }, async t => {
  const { call, page, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Running Preview observation', platform: 'react' });
  let buildCount = 0;
  const builds = channel('jenzi.preview.build');
  const count = (build) => { if (build.appId === id) buildCount++; };
  builds.subscribe(count);
  t.after(() => builds.unsubscribe(count));
  const path = 'src/main.jsx';
  const source = [
    'document.getElementById("root").textContent = "Last good frame";',
    'Promise.reject(new Error("Fixture async rejection"));',
    'throw new Error("Fixture render broke token=fixture-secret https://preview.invalid/private?key=hidden");',
  ].join('\n');
  const empty = await call('workspace.read_source', { id });
  const first = await call('workspace.write_files', { id, revision: empty.revision, files: { [path]: source } });
  const tab = await page('/workspace?app=' + id);
  const frame = tab.frameLocator('iframe[title="React app preview"]');
  await frame.getByText('Last good frame', { exact: true }).waitFor();
  await tab.evaluate(() => window.postMessage({
    type: 'jenzi:preview-runtime-error', kind: 'error', message: 'Forged parent message',
  }, location.origin));
  const before = await call('workspace.read_source', { id });
  const originalBuild = (await call('workspace.preview', { id })).artifact.key;
  const beforeRead = buildCount;
  const inspect = { toolId: 'workspace.preview_status', input: {}, read: true };
  async function status(app = id) {
    return toolOutput((await turn([inspect], app)).results[0], inspect.toolId);
  }

  const running = await status();
  assert.deepEqual(running.lastBuild, { revision: first.revision.revisionId, ok: true });
  assert.equal(running.shownRevision, first.revision.revisionId);
  assert.equal(running.observed, true);
  assert.ok(running.runtimeErrors.some(error =>
    error.kind === 'error' && error.message.includes('Fixture render broke')));
  assert.ok(running.runtimeErrors.some(error =>
    error.kind === 'unhandledrejection' && error.message.includes('Fixture async rejection')));
  assert.doesNotMatch(JSON.stringify(running.runtimeErrors), /fixture-secret|preview\.invalid|Forged parent message/);
  const unchanged = await call('workspace.read_source', { id });
  assert.deepEqual(unchanged.files, before.files);
  assert.deepEqual(unchanged.revision, before.revision);
  assert.equal((await call('workspace.preview', { id })).artifact.key, originalBuild);
  assert.equal(beforeRead, 1);
  assert.equal(buildCount, beforeRead, 'Reading Preview status must not compile a project');

  const broken = await call('workspace.save_file', {
    id, path, revision: unchanged.revision, content: 'import "./fixture-missing";\n' + source,
  });
  await tab.getByRole('alert').filter({ hasText: /Unsupported import/ }).waitFor();
  await frame.getByText('Last good frame', { exact: true }).waitFor();
  const failed = await status();
  assert.equal(failed.lastBuild.revision, broken.revision.revisionId);
  assert.equal(failed.lastBuild.ok, false);
  assert.match(failed.lastBuild.error, /Unsupported import: \.\/fixture-missing/);
  assert.equal(failed.shownRevision, first.revision.revisionId);
  assert.equal(failed.observed, true);
  assert.deepEqual(failed.runtimeErrors, running.runtimeErrors);
  assert.equal(buildCount, beforeRead + 1);

  await tab.getByRole('tab', { name: 'Code' }).click();
  const closed = await status();
  assert.equal(closed.observed, false);
  assert.equal(closed.shownRevision, null);
  assert.deepEqual(closed.runtimeErrors, []);

  const linked = await call('apps.create', { name: 'Linked Preview observation', platform: 'linked' });
  const linkedSource = await call('workspace.read_source', { id: linked.id });
  const entry = 'apps/web/src/main.tsx';
  const linkedBuild = await call('workspace.write_files', { id: linked.id, revision: linkedSource.revision,
    files: { [entry]: linkedSource.files[entry] + '\nPromise.reject(new Error("Fixture linked web rejection"));\n' } });
  const paired = await page('/live-preview?app=' + linked.id);
  await paired.frameLocator('iframe[title="React web preview"]').getByRole('textbox', { name: 'New task' }).waitFor();
  const pairedStatus = await status(linked.id);
  assert.equal(pairedStatus.observed, true);
  assert.equal(pairedStatus.shownRevision, linkedBuild.revision.revisionId);
  assert.ok(pairedStatus.runtimeErrors.some(error => error.message.includes('Fixture linked web rejection')));
});
