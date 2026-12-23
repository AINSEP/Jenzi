import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';
import { npmOutsidePath } from './package-registry-fixture.mjs';

test('a custom test script without conventionally named files still requires review and reports the real exit', async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Explicit checks', platform: 'vue' });
  const root = join(f.profile, id, 'files');
  const { files } = await f.call('workspace.read_source', { id });
  const pkg = JSON.parse(files['package.json']);
  pkg.scripts.test = 'node src/verify.js';
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg));
  await writeFile(join(root, 'src/verify.js'), "console.error('fixture verification failed'); process.exitCode = 1;");
  const toolId = 'workspace.run_tests';
  const run = async decision => {
    const outcome = await f.turn([{ toolId, input: {} }], id, { onApproval: ({ html }) => {
      assert.match(html, /node src\/verify\.js/);
      return decision;
    } });
    assert.equal(outcome.approvals, 1);
    return toolOutput(outcome.results[0], toolId);
  };
  assert.equal((await run('deny')).status, 'declined');
  const failed = await run('approve');
  assert.equal(failed.status, 'failed');
  assert.match(failed.message, /fixture verification failed/);
  await writeFile(join(root, 'src/verify.js'), "import assert from 'node:assert/strict'; assert.equal(1 + 1, 2);");
  assert.equal((await run('approve')).status, 'passed');
});

test('an assistant approval cannot run tests after the owner saves a different revision', { timeout: 90_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Intervening save', platform: 'react' });
  await f.call('workspace.offline_todo', { id });
  const marker = join(f.scratch, 'stale-test-executed');
  await writeFile(join(f.profile, id, 'files', '__tests__/unit/review.test.mjs'),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
  const read = () => f.call('workspace.read_source', { id });
  const before = await read();
  const path = 'web/src/styles.css';
  const content = before.files[path] + '\nbody { color: navy; }\n';
  const step = { toolId: 'workspace.run_tests', input: {} };
  const outcome = await f.turn([step], id, { onApproval: async ({ html }) => {
    assert.match(html, /review\.test\.mjs/);
    assert.ok(html.includes(before.revision.revisionId));
    const edit = await f.call('workspace.save_file', { id, path, content, revision: before.revision });
    assert.notEqual(edit.revision.revisionId, before.revision.revisionId);
    return 'approve';
  } });
  assert.equal(outcome.approvals, 1);
  const result = toolOutput(outcome.results[0], step.toolId);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  assert.deepEqual((await read()).files, { ...before.files, [path]: content });
  assert.match(result.message, /changed.*review again/i);
  assert.doesNotMatch(JSON.stringify(result), /denied|declined/i);
  assert.equal(result.status, 'stale');
  const fresh = await f.turn([step], id, { onApproval: () => 'approve' });
  assert.equal(fresh.approvals, 1);
  assert.equal(toolOutput(fresh.results[0], step.toolId).status, 'passed');
  assert.equal(await readFile(marker, 'utf8'), 'ran');
});

test('saved app tests require one owner decision per revision in Workbench and chat', { timeout: 120_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Reviewed app', platform: 'react' });
  const read = () => f.call('workspace.read_source', { id });
  assert.deepEqual((await read()).files, {}, 'Planning a React app leaves the workspace empty');
  await f.call('workspace.offline_todo', { id });
  const { files } = await read();
  assert.equal(JSON.parse(files['package.json']).scripts.check, 'node jenzi-check.mjs');
  assert.ok(files['jenzi-check.mjs']);
  assert.equal(JSON.parse(files['package.json']).scripts.test, 'node --test');
  assert.deepEqual(Object.keys(files).filter(path => path.startsWith('__tests__/')).sort(),
    ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md']);
  for (const path of Object.keys(files).filter(path => path.startsWith('__tests__/'))) {
    assert.match(files[path], /^[^\n]+\n$/);
  }
  assert.match(files['__tests__/unit/README.md'], /mirror.*source/i);
  const page = await browserTab(f, '/workspace?app=' + id);
  // Run tests is in the header's "More actions" menu, so each run opens the menu first.
  const run = { async click() {
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Run tests', exact: true }).click();
  } };
  await run.click();
  await page.getByText('No tests yet', { exact: true }).waitFor();
  const step = { toolId: 'workspace.run_tests', input: {} };
  const direct = await fetch(f.url + '/api/tools/call', { method: 'POST',
    headers: { origin: f.url, 'content-type': 'application/json', ...f.sessionHeaders() },
    body: JSON.stringify({ tool: step.toolId, input: { id, windowId: id } }) });
  assert.equal(direct.status, 403, 'A raw call with no owner frame cannot request a test review');
  const empty = await f.turn([step], id);
  assert.equal(toolOutput(empty.results[0], step.toolId).message, 'No tests yet');
  const path = '__tests__/unit/one.test.mjs';
  const target = join(f.profile, id, 'files', path);
  const marker = join(f.scratch, 'test-executed');
  await writeFile(target, [
    "import test from 'node:test';",
    "import { writeFileSync } from 'node:fs';",
    "import assert from 'node:assert/strict';",
    "test('isolated copy', () => {",
    `  writeFileSync(${JSON.stringify(marker)}, 'ran');`,
    "  assert.equal(process.env.JENZI_SHELL_DATA_DIR, undefined);",
    "  assert.equal(process.env.HOME, process.cwd());",
    "});",
  ].join('\n'));
  const headless = await f.turn([step], id);
  const missing = toolOutput(headless.results[0], step.toolId);
  assert.equal(headless.approvals, 0);
  assert.equal(missing.status, 'unavailable');
  assert.match(missing.message, /approval.*unavailable.*chat/i);
  assert.doesNotMatch(JSON.stringify(missing), /denied|declined/i);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  const denied = await f.turn([step], id, { onApproval: () => 'deny' });
  assert.equal(denied.approvals, 1);
  assert.equal(toolOutput(denied.results[0], step.toolId).status, 'declined');
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  const nextTestRequest = () => page.waitForRequest(request =>
    request.method() === 'POST' && request.url() === f.url + '/api/tools/call' && request.postDataJSON()?.tool === step.toolId);
  async function testResult(request) {
    const response = await request.response();
    assert.equal(response.status(), 200);
    return response.json();
  }
  const review = nextTestRequest();
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run this app’s tests?' });
  await dialog.getByText(path, { exact: true }).waitFor();
  await dialog.getByText(/Only run code you trust.*can use the network.*not walled off from your other files/).waitFor();
  const { windowId } = (await review).postDataJSON().input;
  await assertBrowserRequest(await review);
  assert.ok(windowId && windowId !== id);
  const cancellation = nextTestRequest();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const cancelled = (await cancellation).postDataJSON().input;
  await assertBrowserRequest(await cancellation);
  assert.ok(cancelled.token && cancelled.cancel === true);
  assert.equal(cancelled.id, id);
  assert.equal(cancelled.windowId, windowId);
  const cancellationResult = await testResult(await cancellation);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  assert.match(cancellationResult.message, /cancelled/i);
  const response = await f.turn([step], id, { onApproval: ({ html }) => {
    assert.match(html, /one\.test\.mjs/);
    assert.match(html, /node --test/);
    assert.match(html, /Reviewed app/);
    return 'approve';
  } });
  assert.equal(response.approvals, 1);
  assert.equal(toolOutput(response.results[0], step.toolId).status, 'passed');
  assert.equal(await readFile(marker, 'utf8'), 'ran');
  proveTool(t, step.toolId, 'workspace');
  await run.click();
  await dialog.getByText(path, { exact: true }).waitFor();
  await writeFile(target, [
    "import test from 'node:test';",
    "import { writeFileSync } from 'node:fs';",
    `test('two', () => { writeFileSync(${JSON.stringify(marker)}, 'two'); throw Error('fixture'); });`,
  ].join('\n'));
  const stale = nextTestRequest();
  await dialog.getByRole('button', { name: 'Trust and run' }).click();
  await page.getByText(/changed.*review again/i).waitFor();
  const staleResult = await testResult(await stale);
  assert.match(staleResult.message, /changed.*review again/i);
  assert.equal(await readFile(marker, 'utf8'), 'ran');
  // The stale decision consumed its ticket. Require a new review for the file now on disk
  // before clicking the identically named action in the replacement dialog.
  await dialog.waitFor({ state: 'detached' });
  const current = await read();
  const [reviewAgain] = await Promise.all([nextTestRequest(), run.click()]);
  await assertBrowserRequest(reviewAgain);
  assert.deepEqual(reviewAgain.postDataJSON().input, { id, windowId });
  const fresh = await testResult(reviewAgain);
  assert.equal(fresh.status, 'approval');
  assert.ok(fresh.token && fresh.token !== (await stale).postDataJSON().input.token);
  assert.equal(fresh.revision, current.revision.revisionId);
  await dialog.getByText(fresh.revision, { exact: true }).waitFor();
  await dialog.getByText(path, { exact: true }).waitFor();
  const execute = nextTestRequest();
  await dialog.getByRole('button', { name: 'Trust and run' }).click();
  assert.deepEqual((await execute).postDataJSON().input, { id, windowId, token: fresh.token });
  assert.equal((await testResult(await execute)).status, 'failed');
  await page.getByText(/Tests failed/).waitFor();
  assert.equal(await readFile(marker, 'utf8'), 'two');
  assert.deepEqual([cancellationResult.status, staleResult.status], ['cancelled', 'stale']);
  assert.doesNotMatch(JSON.stringify([cancellationResult, staleResult]), /denied|declined/i);
});

for (const platform of ['expo', 'react']) {
  test('chat runs reviewed ' + platform + ' tests using npm from the desktop user toolchain', { timeout: 90_000 }, async t => {
    const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const marker = join(f.scratch, 'reviewed-test-ran');
    const path = '__tests__/unit/smoke.test.mjs';
    const content = [
      "import test from 'node:test';",
      "import { writeFileSync } from 'node:fs';",
      `test('the reviewed suite ran', () => writeFileSync(${JSON.stringify(marker)}, 'ran'));`,
    ].join('\n');
    const entry = platform === 'expo'
      ? [{ path: 'mobile/src/App.tsx', content: 'export default function App() { return null; }' },
        { path: 'core/hooks.ts', content: 'export {};' }]
      : [{ path: 'web/src/App.jsx', content: 'export default function App() { return null; }' }];
    const steps = [
      { toolId: 'apps.create', input: { name: 'Reviewed task', platform } },
      { toolId: 'workspace.write_files', input: { files: [...entry, { path, content }] } },
      { toolId: 'workspace.run_tests', input: {} },
    ];
    await npmOutsidePath(f.scratch, async (useDesktopPath, npmCalls) => {
      const outcome = await f.turn(steps, undefined, { onApproval: async ({ html }) => {
        assert.match(html, /smoke\.test\.mjs/);
        await assert.rejects(readFile(marker), { code: 'ENOENT' });
        useDesktopPath();
        return 'approve';
      } });
      toolOutput(outcome.results[0], steps[0].toolId);
      toolOutput(outcome.results[1], steps[1].toolId);
      assert.equal(outcome.approvals, 1);
      const result = toolOutput(outcome.results[2], steps[2].toolId);
      assert.equal(result.status, 'passed', result.message);
      assert.equal(await readFile(marker, 'utf8'), 'ran');
      assert.deepEqual((await npmCalls()).map(argv => argv[0]), ['test']);
    });
  });
}
