import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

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
  const page = await f.page('/workspace?app=' + id);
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
  await writeFile(target, [
    "import test from 'node:test';",
    "import { writeFileSync } from 'node:fs';",
    "import assert from 'node:assert/strict';",
    "test('isolated copy', () => {",
    "  assert.equal(process.env.JENZI_SHELL_DATA_DIR, undefined);",
    "  assert.equal(process.env.HOME, process.cwd());",
    "  assert.throws(() => writeFileSync('unexpected', 'no'), { code: 'ERR_ACCESS_DENIED' });",
    "});",
  ].join('\n'));
  const headless = await f.turn([step], id);
  assert.equal(toolOutput(headless.results[0], step.toolId).status, 'declined');
  const denied = await f.turn([step], id, { onApproval: () => 'deny' });
  assert.equal(denied.approvals, 1);
  assert.equal(toolOutput(denied.results[0], step.toolId).status, 'declined');
  const nextTestRequest = () => page.waitForRequest(request =>
    request.method() === 'POST' && request.url() === f.url + '/api/tools/call' && request.postDataJSON()?.tool === step.toolId);
  const review = nextTestRequest();
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Run this app’s tests?' });
  await dialog.getByText(path, { exact: true }).waitFor();
  await dialog.getByText(/Only run code you trust.*can use the network.*not a security sandbox/).waitFor();
  const { windowId } = (await review).postDataJSON().input;
  assert.ok(windowId && windowId !== id);
  const cancellation = nextTestRequest();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const cancelled = (await cancellation).postDataJSON().input;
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
