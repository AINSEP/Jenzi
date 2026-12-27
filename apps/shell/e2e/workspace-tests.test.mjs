import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';
import { npmOutsidePath } from './package-registry-fixture.mjs';

// A chat window is open to show cards, and any card fails the test.
const noCard = { onApproval: () => assert.fail('Running app tests shows no approval card') };

test('a custom test script without conventionally named files runs without a card and reports the real exit', async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Explicit checks', platform: 'vue' });
  const root = join(f.profile, id, 'files');
  const { files } = await f.call('workspace.read_source', { id });
  const pkg = JSON.parse(files['package.json']);
  pkg.scripts.test = 'node src/verify.js';
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg));
  await writeFile(join(root, 'src/verify.js'), "console.error('fixture verification failed'); process.exitCode = 1;");
  const toolId = 'workspace.run_tests';
  const run = async () => {
    const outcome = await f.turn([{ toolId, input: {} }], id, noCard);
    assert.equal(outcome.approvals, 0);
    return toolOutput(outcome.results[0], toolId);
  };
  const failed = await run();
  assert.equal(failed.status, 'failed');
  assert.match(failed.message, /fixture verification failed/);
  await writeFile(join(root, 'src/verify.js'), "import assert from 'node:assert/strict'; assert.equal(1 + 1, 2);");
  assert.equal((await run()).status, 'passed');
});

test('saved app tests run from Workbench and chat without an approval card', { timeout: 120_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Test runs', platform: 'react' });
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
    body: JSON.stringify({ tool: step.toolId, input: { id } }) });
  assert.equal(direct.status, 403, 'A raw call with no owner frame cannot run tests');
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
  const response = await f.turn([step], id, noCard);
  assert.equal(response.approvals, 0);
  assert.equal(toolOutput(response.results[0], step.toolId).status, 'passed');
  assert.equal(await readFile(marker, 'utf8'), 'ran');
  proveTool(t, step.toolId, 'workspace');
  await writeFile(target, [
    "import test from 'node:test';",
    "import { writeFileSync } from 'node:fs';",
    `test('two', () => { writeFileSync(${JSON.stringify(marker)}, 'two'); throw Error('fixture'); });`,
  ].join('\n'));
  const posted = page.waitForRequest(request =>
    request.method() === 'POST' && request.url() === f.url + '/api/tools/call' && request.postDataJSON()?.tool === step.toolId);
  await run.click();
  const request = await posted;
  await assertBrowserRequest(request);
  assert.deepEqual(request.postDataJSON().input, { id });
  const answered = await request.response();
  assert.equal(answered.status(), 200);
  assert.equal((await answered.json()).status, 'failed');
  await page.getByText(/Tests failed/).waitFor();
  assert.equal(await readFile(marker, 'utf8'), 'two');
  assert.equal(await page.getByRole('dialog').count(), 0, 'Running tests opens no dialog');
});

for (const platform of ['expo', 'react']) {
  test('chat runs ' + platform + ' tests using npm from the desktop user toolchain', { timeout: 90_000 }, async t => {
    const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const marker = join(f.scratch, 'app-test-ran');
    const path = '__tests__/unit/smoke.test.mjs';
    const content = [
      "import test from 'node:test';",
      "import { writeFileSync } from 'node:fs';",
      `test('the saved suite ran', () => writeFileSync(${JSON.stringify(marker)}, 'ran'));`,
    ].join('\n');
    const entry = platform === 'expo'
      ? [{ path: 'mobile/src/App.tsx', content: 'export default function App() { return null; }' },
        { path: 'core/hooks.ts', content: 'export {};' }]
      : [{ path: 'web/src/App.jsx', content: 'export default function App() { return null; }' }];
    const steps = [
      { toolId: 'apps.create', input: { name: 'Toolchain task', platform } },
      { toolId: 'workspace.write_files', input: { files: [...entry, { path, content }] } },
    ];
    const step = { toolId: 'workspace.run_tests', input: {} };
    await npmOutsidePath(f.scratch, async (useDesktopPath, npmCalls) => {
      const saved = await f.turn(steps, undefined, noCard);
      const { id } = toolOutput(saved.results[0], steps[0].toolId);
      toolOutput(saved.results[1], steps[1].toolId);
      useDesktopPath();
      const outcome = await f.turn([step], id, noCard);
      assert.equal(outcome.approvals, 0);
      const result = toolOutput(outcome.results[0], step.toolId);
      assert.equal(result.status, 'passed', result.message);
      assert.equal(await readFile(marker, 'utf8'), 'ran');
      assert.deepEqual((await npmCalls()).map(argv => argv[0]), ['test']);
    });
  });
}
