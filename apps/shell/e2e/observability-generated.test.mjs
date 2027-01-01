import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { createPortPlan } from '../server/port-plan.ts';

const scratch = fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/obs-scratch/', import.meta.url));
const width = { width: 1440, height: 950 };
const secret = 'fixture-generated-crash-secret';

async function scaffoldShell(t) {
  await mkdir(join(scratch, 'shots'), { recursive: true });
  // Match the Observability AI fixture: a simulated checkout beside the agent's scratch home.
  const repoRoot = await mkdtemp(join(scratch, 'checkout-'));
  return actionFixture(t, { scratchRoot: scratch, sandbox: true, shellOptions: {
    portPlan: createPortPlan(5478, '5470-5479'), agyConfigHome: repoRoot, repoRoot,
  } });
}

test('new web app recovers in preview and exported entry', { timeout: 120_000 }, async t => {
  const { call, page, url } = await scaffoldShell(t);
  const { id } = await call('apps.create', { name: 'Web recovery fixture', platform: 'react' });
  await call('workspace.offline_todo', { id });
  const initial = await call('workspace.read_source', { id });
  const broken = initial.files['web/src/App.tsx'].replace('export default function App() {',
    'export default function App() { if (globalThis.__obsCrash) { globalThis.__obsReached = true; throw new Error("token=' + secret + '"); }');
  assert.notEqual(initial.files['web/src/App.tsx'], broken);
  await call('workspace.write_files', { id, revision: initial.revision, files: { 'web/src/App.tsx': broken } });

  const tab = await page('/brand/jenzi-mark-black-64.png');
  await tab.setViewportSize(width);
  await tab.addInitScript(() => { globalThis.__obsCrash = true; });
  await tab.goto(url + '/workspace?app=' + id + '&tab=preview', { waitUntil: 'commit' });
  const frame = tab.frameLocator('iframe[title="React app preview"]');
  const recovery = frame.getByTestId('kit-error-boundary');
  const iframe = tab.locator('iframe[title="React app preview"]');
  const rendered = await (await iframe.elementHandle()).contentFrame();
  await rendered.waitForFunction(() => globalThis.__obsReached === true);
  const managedRecovers = await recovery.waitFor({ timeout: 6_000 }).then(() => true, () => false);
  if (managedRecovers) {
    assert.doesNotMatch(await recovery.innerText(), new RegExp(secret + '|ERR-'));
    await tab.screenshot({ path: join(scratch, 'shots', 'jenzi-new-web-preview-recovery.png'), fullPage: true });
    await rendered.evaluate(() => { globalThis.__obsCrash = false; });
    await recovery.getByRole('button', { name: /try again|retry/i }).click();
    await frame.getByRole('heading', { name: 'Todo list' }).waitFor();
  }

  const files = (await call('workspace.read_source', { id })).files;
  const exported = await mkdtemp(join(scratch, 'exported-web-'));
  for (const [name, contents] of Object.entries(files)) {
    const path = join(exported, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  // Serve web/ as the exported package.json's `vite web` does. Use the installed pins, with no install scripts or network.
  const resolve = Object.fromEntries(['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@jini-ai/ui'].map(id => [id, fileURLToPath(import.meta.resolve(id))]));
  const server = await createServer({ root: join(exported, 'web'), configFile: false, cacheDir: join(exported, '.vite'),
    resolve: { alias: Object.entries(resolve).map(([find, replacement]) => ({ find: new RegExp('^' + find + '$'), replacement })) },
    server: { host: '127.0.0.1', port: 5477, strictPort: true, hmr: false, fs: { allow: [exported, ...Object.values(resolve).map(dirname),
      fileURLToPath(new URL('../../../node_modules', import.meta.url))] } },
  });
  t.after(() => server.close());
  await server.listen();
  await tab.goto('http://127.0.0.1:5477/');
  const exportedRecovery = tab.getByTestId('kit-error-boundary');
  await tab.waitForFunction(() => globalThis.__obsReached === true);
  const exportedRecovers = await exportedRecovery.waitFor({ timeout: 6_000 }).then(() => true, () => false);
  assert.deepEqual({ managedRecovers, exportedRecovers },
    { managedRecovers: true, exportedRecovers: true }, 'The new web scaffold threw, but its managed or exported entry does not recover.');
  const shell = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(JSON.parse(files['package.json']).dependencies['@jini-ai/ui'], shell.dependencies['@jini-ai/ui'],
    'the exported app uses the reviewed shell UI pin');
  assert.doesNotMatch(await exportedRecovery.innerText(), new RegExp(secret + '|ERR-'));
  await tab.screenshot({ path: join(scratch, 'shots', 'jenzi-exported-web-recovery.png'), fullPage: true });
  await tab.evaluate(() => { globalThis.__obsCrash = false; });
  await exportedRecovery.getByRole('button', { name: /try again|retry/i }).click();
  await tab.getByRole('heading', { name: 'Todo list' }).waitFor();

  // A normal first agent write (no offline starter) receives the same recovery entry.
  const app = await call('apps.create', { name: 'Default web entry fixture', platform: 'react' });
  const blank = await call('workspace.read_source', { id: app.id });
  const created = await call('workspace.write_files', { id: app.id, revision: blank.revision,
    files: { 'web/src/App.jsx': 'export default function App() { return null; }' } });
  assert.equal(created.files['web/src/main.tsx'], files['web/src/main.tsx']);
});

test('linked web crash reaches the AI log and stale or foreign frame does not', { timeout: 180_000 }, async t => {
  const { call, page, url, turn, profile } = await scaffoldShell(t);
  const { id } = await call('apps.create', { name: 'Linked recovery fixture', platform: 'linked' });
  const other = await call('apps.create', { name: 'Foreign log fixture', platform: 'react' });
  const otherRevision = (await call('workspace.read_source', { id: other.id })).revision.revisionId;
  const logDir = join(profile, 'observability');
  const foreignId = 'ERR-EEEE-1234-5678-ABCD';
  await mkdir(logDir, { recursive: true });
  await writeFile(join(logDir, 'incidents.jsonl'), JSON.stringify({ seq: 1, at: new Date().toISOString(),
    level: 'error', source: 'server', message: '[incident] Foreign scope sentinel', errorId: foreignId,
    appId: other.id, revision: otherRevision }) + '\n', { mode: 0o600 });
  const initial = await call('workspace.read_source', { id });
  const path = 'web/src/App.tsx';
  const crash = initial.files[path].replace(/function Board\(([^\n]+)\) \{/,
    '$&\n  if (Reflect.get(globalThis, "__obsCrash")) throw new Error("token=' + secret + '");');
  assert.notEqual(initial.files[path], crash, 'The fixture must modify the render beneath the linked boundary.');
  const saved = await call('workspace.write_files', { id, revision: initial.revision, files: { [path]: crash } });
  const tab = await page('/brand/jenzi-mark-black-64.png');
  await tab.addInitScript(() => { globalThis.__obsCrash = true; });
  const isAction = (request, tool) => new URL(request.url()).pathname === '/api/tools/call'
    && request.method() === 'POST' && request.postDataJSON()?.tool === tool;
  const reports = [];
  tab.on('response', response => {
    if (isAction(response.request(), 'workspace.preview_errors')) reports.push(response);
  });
  await tab.goto(url + '/workspace?app=' + id + '&tab=preview', { waitUntil: 'commit' });
  const frame = tab.frameLocator('iframe[title="React web preview"]');
  await frame.getByRole('heading', { name: 'This board couldn’t open.' }).waitFor();
  await tab.screenshot({ path: join(scratch, 'shots', 'jenzi-linked-web-recovery.png'), fullPage: true });
  const getRows = async () => {
    const response = await fetch(url + '/api/admin/v1/workspaces/jenzi/system/server-logs', { headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(response.status, 200);
    return (await response.json()).entries;
  };
  let rows = [];
  for (let i = 0; i < 30 && rows.length === 0; i++) {
    rows = (await getRows()).filter(row => row.appId === id);
    if (!rows.length) await new Promise(resolve => setTimeout(resolve, 100));
  }
  const toolId = 'system_read_server_logs';
  const { results: [result] } = await turn([{ toolId, input: { limit: 10 }, read: true }], id);
  // An app chat reads the whole installation, so pick out this app's entries (see observability-agent.test.mjs).
  const { entries } = toolOutput(result, toolId);
  const own = entries.filter(row => row.appId === id);
  assert.equal(own.length, 1, 'The linked web fallback rendered, but the AI tool did not read exactly one incident for this app.');
  assert.ok(entries.some(row => row.errorId === foreignId), 'The AI tool must read the whole incident log.');
  assert.equal(rows.length, 1);
  assert.deepEqual(own.map(row => [row.errorId, row.revision]), [[rows[0].errorId, saved.revision.revisionId]]);
  assert.match(rows[0].errorId, /^ERR-/);
  assert.ok((await getRows()).some(row => row.errorId === foreignId), 'The owner log must include the foreign-scope control row.');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].status(), 200);
  const observed = reports[0].request().postDataJSON();
  const frameElement = tab.locator('iframe[title="React web preview"]');
  const rendered = await (await frameElement.elementHandle()).contentFrame();
  await rendered.evaluate(() => { globalThis.__obsCrash = false; });
  await frame.getByRole('button', { name: 'Try again', exact: true }).click();
  await frame.getByRole('textbox', { name: 'New task' }).waitFor();
  await tab.evaluate(kind => {
    window.postMessage({ type: 'jenzi:preview-runtime-error', kind, message: 'Foreign parent fault' }, location.origin);
    return new Promise(resolve => setTimeout(resolve, 0));
  }, observed.input.report.kind);
  const hidden = tab.waitForResponse(response => isAction(response.request(), 'workspace.preview_shown')
    && response.request().postDataJSON()?.input?.visible === false);
  await tab.getByRole('tab', { name: 'Code', exact: true }).click();
  // The workbench hides its Preview pane without unmounting the running app.
  await frameElement.waitFor({ state: 'hidden' });
  assert.equal((await hidden).status(), 200);
  assert.equal(reports.length, 1, 'The owner window forwarded a foreign message as if it came from the frame.');
  const status = await tab.evaluate(async body => {
    const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return response.status;
  }, { ...observed, input: { ...observed.input, report: { ...observed.input.report, message: 'Stale frame fault' } } });
  assert.ok(status === 200 || status === 400);
  assert.deepEqual((await getRows()).filter(row => row.appId === id), rows, 'A stale frame changed the durable log.');
  assert.deepEqual((await call('workspace.read_source', { id })).revision, saved.revision);
  assert.equal((await call('workspace.read_source', { id: other.id })).revision.revisionId, otherRevision);
});
