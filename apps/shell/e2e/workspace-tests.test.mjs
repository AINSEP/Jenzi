import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';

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
  const run = page.getByRole('button', { name: 'Run tests', exact: true });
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
  const review = nextTestRequest();
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run this app’s tests?' });
  await dialog.getByText(path, { exact: true }).waitFor();
  await dialog.getByText(/Only run code you trust.*can use the network.*not a security sandbox/).waitFor();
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
  await writeFile(target, "import test from 'node:test'; test('two', () => { throw Error('fixture'); });\n");
  await dialog.getByRole('button', { name: 'Trust and run' }).click();
  await page.getByText(/changed.*review again/i).waitFor();
  await run.click();
  await dialog.getByRole('button', { name: 'Trust and run' }).click();
  await page.getByText(/Tests failed/).waitFor();
});
