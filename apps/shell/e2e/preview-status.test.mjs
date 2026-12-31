import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { test } from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { pageMessageRedactorSource, redactPageMessage } from '@jini-ai/observability/redaction/secrets-only';
import { plainPreviewMessage, previewErrorScript, redactPreviewMessage } from '../src/shared/preview-errors.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const inspect = { toolId: 'workspace.preview_status', input: {}, read: true };

test('Workspace mounts Code and the composed Preview tab', { timeout: 60_000 }, async t => {
  const { call, page, url } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Workspace composition fixture', platform: 'react' });
  const tab = await page('/workspace?app=' + id);
  const workbench = tab.getByRole('region', { name: 'Workbench' });
  try {
    await workbench.getByRole('tab', { name: 'Code', exact: true }).waitFor({ timeout: 6000 });
  } catch (error) {
    const module = await tab.request.get(url + '/src/features/workspace/index.tsx');
    assert.equal(module.status(), 200, 'Workspace module must compile: ' + (await module.text()).slice(0, 850));
    throw error;
  }
  await workbench.getByRole('tab', { name: 'Preview', exact: true }).click();
  await workbench.getByRole('tabpanel', { name: 'Preview' }).waitFor();
});

async function reactPreview(call, source) {
  const { id } = await call('apps.create', { name: 'Preview status regression', platform: 'react' });
  const { revision } = await call('workspace.read_source', { id });
  const committed = await call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': source } });
  return { id, committed, route: '/workspace?app=' + id };
}

function waitForPreviewAction(tab, tool, message) {
  return tab.waitForResponse(response => {
    if (response.status() !== 200 || !response.url().endsWith('/api/tools/call')) return false;
    const request = response.request().postDataJSON();
    return request?.tool === tool && (message ? request.input.report?.message.includes(message) : request.input.visible === true);
  });
}

test('a refused preview request shows its reason and Try again instead of the empty-app prompt', { timeout: 60_000 }, async t => {
  const { url, call, page } = await actionFixture(t);
  const { route } = await reactPreview(call, `document.getElementById('root').textContent = 'Recovered frame';`);
  const tab = await page();
  const reason = 'Reconnect the preview view and try again.';
  let refuse = true;
  await tab.route(url + '/api/tools/call', request => refuse && request.request().postDataJSON()?.tool === 'workspace.preview'
    ? request.fulfill({ status: 400, json: { error: reason } }) : request.fallback());
  await tab.goto(url + route);
  const pane = tab.getByRole('tabpanel', { name: 'Preview', exact: true });
  await pane.getByRole('alert').filter({ hasText: reason }).waitFor();
  await pane.getByText('Preview failed. The reason is shown above.').waitFor();
  assert.equal(await pane.getByText('Build an app to see a preview.').count(), 0, 'A failed request is not an empty app');
  refuse = false;
  await pane.getByRole('button', { name: 'Try again', exact: true }).click();
  await tab.frameLocator('iframe[title="React app preview"]').getByText('Recovered frame').waitFor();
  assert.equal(await pane.getByRole('alert').count(), 0);
});

async function chatStatus(send, tab) {
  return toolOutput((await send(tab, [inspect])).results[0], inspect.toolId);
}

test('Preview replaces each ASCII control and preserves non-ASCII text and redaction', () => {
  const controls = String.fromCharCode(...Array.from({ length: 32 }, (_, code) => code), 127);
  const suffix = String.fromCharCode(128) + 'café 資料 🚀';
  const message = '  Before' + controls + suffix + ' token=fixture-secret  ';
  assert.equal(redactPreviewMessage(message, 500), 'Before' + ' '.repeat(33) + suffix + ' token=[redacted]');
  assert.equal(redactPreviewMessage('🚀' + controls + 'after', 4), '🚀  ');
  assert.match(plainPreviewMessage('CSP blocked media-src'), /blocked a sound or video/);
});

test('Preview message redactors compare masking on the same inputs', async t => {
  const limit = 500;
  const redactInPage = runInNewContext(pageMessageRedactorSource());
  const cases = [
    ['URL credentials and query token', 'Fetch https://fixture-user:fixture-password@example.test/path?token=fixture-query failed',
      'Fetch [URL] failed', 'Fetch [REDACTED] failed'],
    ['Expo URL', 'Open exp://example.test:8081 failed', 'Open [URL] failed', 'Open [REDACTED] failed'],
    ['Expo URL without slashes', 'Open exp:fixture-preview failed', 'Open [URL] failed', 'Open [REDACTED] failed'],
    ['WebSocket URL without slashes', 'Open wss:fixture-socket failed', 'Open [URL] failed', 'Open [REDACTED] failed'],
    ['Unix and Windows paths', 'Open /fixture-root/preview.js and D:\\fixture-root\\preview.js',
      'Open [path] and [path]', 'Open [REDACTED] and [REDACTED]'],
    ['Quoted label and value', '"api_key": "fixture value"', '"api_key": [redacted]', '[REDACTED]'],
    ['Unquoted label and value', 'token=fixture-token', 'token=[redacted]', '[REDACTED]'],
    ['Cookie', 'cookie=fixture-cookie', 'cookie=[redacted]', '[REDACTED]'],
    ['Session', 'session=fixture-value', 'session=[redacted]', 'session=[REDACTED]'],
    ['Quoted session label', '"user_session": "fixture value"', '"user_session": [redacted]', '"user_session": [REDACTED]'],
    ['Backtick session label', 'desk-1 `session`=`fixture value`', 'desk-1 `session`=[redacted]', 'desk-1 `session`=[REDACTED]'],
    ['Authorization header', 'Authorization: Bearer fixture-authorization', 'Authorization: [redacted]', '[REDACTED]'],
    ['Bearer', 'Bearer fixture-bearer', '[redacted]', '[REDACTED]'],
    ['GitHub and API key formats', 'ghp_fixturekey1234567890 github_pat_fixturekey1234567890 sk-fixturekey1234567890',
      '[redacted] [redacted] [redacted]', '[REDACTED] [REDACTED] [REDACTED]'],
    ['Multiline value', 'First line\n api_key="fixture\nvalue"\nLast line',
      'First line  api_key=[redacted] Last line', 'First line [REDACTED] Last line'],
  ];
  for (const [name, text, local, shared] of cases) {
    await t.test(name, () => {
      assert.equal(redactPreviewMessage(text, limit), local);
      assert.equal(redactPageMessage({ text, limit }), shared);
      assert.equal(redactInPage({ text, limit }), shared);
    });
  }
});

test('Preview script redacts before posting across the frame boundary', () => {
  const posted = [];
  const window = { addEventListener() {}, parent: { postMessage: report => posted.push(report) } };
  const console = { log() {}, info() {}, warn() {}, error() {} };
  runInNewContext(previewErrorScript, { window, console });
  const text = 'Request failed desk-1 session="fixture value"';
  console.warn(text);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].kind, 'warn');
  assert.equal(posted[0].message, 'Request failed desk-1 session=[redacted]');
  assert.equal(posted[0].message, redactPreviewMessage(text, 500));
  for (const [message, expected] of [
    ['session=fixture-value', 'session=[redacted]'],
    ['"user_session": "fixture value"', '"user_session": [redacted]'],
    ['desk-1 `session`: "fixture value"', 'desk-1 `session`: [redacted]'],
    ['`user_session`=`fixture value` desk-1', '`user_session`=[redacted] desk-1'],
  ]) {
    console.warn(message);
    assert.equal(posted.at(-1).message, expected);
    assert.equal(redactPreviewMessage(message, 500), expected);
  }
});

test('Preview script keeps the reason when the browser says only "Uncaught"', () => {
  const posted = [];
  let onError;
  const window = { addEventListener(type, listener) { if (type === 'error') onError = listener; },
    parent: { postMessage: report => posted.push(report) } };
  const console = { log() {}, info() {}, warn() {}, error() {} };
  const context = createContext({ window, console, setTimeout: run => run() });
  runInContext(previewErrorScript, context);
  // The reporter checks "instanceof Error", so the thrown value has to come from the same realm.
  const error = runInContext(`Object.assign(new Error("Failed to execute 'pushState' on 'History'"), { name: 'SecurityError' })`, context);
  // Chrome's event for an uncaught DOMException: the event message carries no reason at all.
  onError({ message: 'Uncaught ', error, lineno: 1, colno: 2 });
  assert.equal(posted.at(-1).message, "SecurityError: Failed to execute 'pushState' on 'History'");
});

test('Preview status redacts synthetic Expo Go links', { timeout: 145_000 }, async t => {
  const { url, call, page, send } = await actionFixture(t);
  const link = 'exp://192.0.2.50:5418';
  const useful = 'Fixture Expo launch failed';
  const { route } = await reactPreview(call, `throw new Error(${JSON.stringify(`${useful} (${link})`)});`);
  const tab = await page();
  const reported = waitForPreviewAction(tab, 'workspace.preview_errors', useful);
  await tab.goto(url + route);
  await reported;
  const status = await chatStatus(send, tab);
  const errors = JSON.stringify(status.runtimeErrors);
  assert.ok(errors.includes(useful), 'Keep the useful Expo error text');
  assert.ok(!errors.includes(link) && !errors.includes('exp://'), 'Expo launch link appeared in the tool result');
});

test('Preview status in wide-window chat omits the narrow-window error before and after close', { timeout: 145_000 }, async t => {
  const { url, call, page, send } = await actionFixture(t);
  const narrowError = 'Fixture narrow-window-only error';
  const { route, committed } = await reactPreview(call, `
    const narrow = innerWidth < 750;
    document.getElementById('root').textContent = narrow ? 'Narrow frame' : 'Wide frame';
    if (narrow) throw new Error(${JSON.stringify(narrowError)});
  `);
  const wide = await page();
  await wide.setViewportSize({ width: 1800, height: 950 });
  const wideShown = waitForPreviewAction(wide, 'workspace.preview_shown');
  await wide.goto(url + route);
  await wide.frameLocator('iframe[title="React app preview"]').getByText('Wide frame').waitFor();
  await wideShown;

  const narrow = await wide.context().newPage();
  await narrow.setViewportSize({ width: 650, height: 950 });
  const narrowReported = waitForPreviewAction(narrow, 'workspace.preview_errors', narrowError);
  const narrowShown = waitForPreviewAction(narrow, 'workspace.preview_shown');
  await narrow.goto(url + route);
  await Promise.all([narrowReported, narrowShown]);
  const beforeClose = await chatStatus(send, wide);
  await narrow.close();
  const afterClose = await chatStatus(send, wide);

  for (const status of [beforeClose, afterClose]) {
    assert.equal(status.shownRevision, committed.revision.revisionId);
    assert.equal(status.observed, true);
  }
  const containsNarrowError = ({ runtimeErrors }) => runtimeErrors.some(({ message }) => message.includes(narrowError));
  assert.deepEqual([containsNarrowError(beforeClose), containsNarrowError(afterClose)], [false, false],
    'Wide-window chat received the narrow-only error [before close, after close]');
});

test('Preview status records a rejected agent write without replacing the good revision', { timeout: 145_000 }, async t => {
  const { url, call, page, send } = await actionFixture(t);
  const good = 'Last good agent-write frame';
  const { id, route, committed } = await reactPreview(call,
    `document.getElementById('root').textContent = ${JSON.stringify(good)};`);
  const tab = await page();
  const shown = waitForPreviewAction(tab, 'workspace.preview_shown');
  await tab.goto(url + route);
  const frame = tab.frameLocator('iframe[title="React app preview"]').getByText(good);
  await frame.waitFor();
  await shown;
  const baseline = await chatStatus(send, tab);
  assert.deepEqual(baseline.lastBuild, { revision: committed.revision.revisionId, ok: true });

  const rejected = { toolId: 'workspace.write_files', input: { files: {
    'web/src/main.jsx': 'import "./fixture-missing-agent-write";\n',
  } } };
  const { results: [write, readback] } = await send(tab, [rejected, inspect]);
  const diagnostic = /Unsupported import: \.\/fixture-missing-agent-write/;
  assert.match(JSON.stringify(write), diagnostic, 'The fixture write must be rejected by the compiler');
  const status = toolOutput(readback, inspect.toolId);
  assert.deepEqual((await call('workspace.read_source', { id })).revision, committed.revision);
  assert.equal(status.shownRevision, committed.revision.revisionId);
  await frame.waitFor();
  assert.equal(status.lastBuild.ok, false, 'Preview status still reports the previous successful build');
  assert.match(status.lastBuild.error, diagnostic);
});

test("agent reads the running Preview's runtime error without rebuilding", { timeout: 145_000 }, async t => {
  const { call, page, turn } = await actionFixture(t, { previewListeners: true });
  const { id } = await call('apps.create', { name: 'Running Preview observation', platform: 'react' });
  let buildCount = 0;
  const builds = channel('jenzi.preview.build');
  const count = (build) => { if (build.appId === id) buildCount++; };
  builds.subscribe(count);
  t.after(() => builds.unsubscribe(count));
  const path = 'web/src/main.jsx';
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
  const entry = 'web/src/main.tsx';
  const linkedBuild = await call('workspace.write_files', { id: linked.id, revision: linkedSource.revision,
    files: { [entry]: linkedSource.files[entry] + '\nPromise.reject(new Error("Fixture linked web rejection"));\n' } });
  const paired = await page('/live-preview?app=' + linked.id);
  await paired.frameLocator('iframe[title="React web preview"]').getByRole('textbox', { name: 'New task' }).waitFor();
  const pairedStatus = await status(linked.id);
  assert.equal(pairedStatus.observed, true);
  assert.equal(pairedStatus.shownRevision, linkedBuild.revision.revisionId);
  assert.ok(pairedStatus.runtimeErrors.some(error => error.message.includes('Fixture linked web rejection')));
});

test('a startup error reaches the replacement lease once for the same revision', { timeout: 60_000 }, async t => {
  const { url, call, request, page, send } = await actionFixture(t, { sandbox: true, selectFixtureModel: 'claude-sonnet-4-5' });
  const thrown = 'Fixture error during lease replacement';
  const message = 'Uncaught Error: ' + thrown;
  const { id, route } = await reactPreview(call, `throw new Error(${JSON.stringify(thrown)});`);
  const tab = await page();
  let replacement, viewId;
  const reports = [];
  let acknowledge;
  const reported = new Promise(resolve => { acknowledge = resolve; });
  await tab.route(url + '/api/tools/call', async intercepted => {
    const { tool, input } = intercepted.request().postDataJSON();
    if (tool === 'workspace.preview_shown' && !replacement) await reported;
    if (tool !== 'workspace.preview_errors' || input.report.message !== message) return intercepted.fallback();
    viewId = input.viewId;
    reports.push(input.leaseVersion);
    if (!replacement) {
      try {
        replacement = await call('workspace.preview', { id, viewId });
        const response = await request(tool, input);
        return await intercepted.fulfill({ status: response.status, json: await response.json() });
      } finally {
        acknowledge();
      }
    }
    return intercepted.fallback();
  });
  const retried = tab.waitForResponse(response => response.ok() && response.url().endsWith('/api/tools/call') &&
    response.request().postDataJSON()?.tool === 'workspace.preview_errors' &&
    response.request().postDataJSON()?.input.leaseVersion === replacement?.leaseVersion, { timeout: 15_000 });
  void retried.catch(() => {});
  await tab.goto(url + route);
  assert.deepEqual(await (await retried).json(), { status: 'accepted' });
  assert.equal(reports.length, 2);
  assert.notEqual(reports[0], reports[1]);
  await tab.evaluate(async ({ id, viewId, leaseVersion }) => {
    const response = await fetch('/api/tools/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'workspace.preview_shown', input: { id, viewId, leaseVersion, visible: true } }),
    });
    if (!response.ok) throw new Error(await response.text());
  }, { id, viewId, leaseVersion: replacement.leaseVersion });
  const status = await chatStatus(send, tab);
  assert.equal(status.runtimeErrors.filter(error => error.message === message).length, 1);
});

test('a preview diagnostic clipped beside an emoji never sends half a character', { timeout: 100_000 }, async t => {
  const { url, call, page } = await actionFixture(t, { sandbox: true });
  const prefix = 'Fixture boundary ' + 'a'.repeat(482);
  assert.equal(prefix.length, 499);
  const { route } = await reactPreview(call, 'void Promise.reject(' + JSON.stringify(prefix + '🚀') + ');');
  const tab = await page();
  const sent = waitForPreviewAction(tab, 'workspace.preview_errors', 'Fixture boundary');
  await tab.goto(url + route + '&tab=preview');
  const { input } = (await sent).request().postDataJSON();
  assert.equal(input.report.message, prefix);
});
