import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { repairAction } from './fixtures/preview-repair.mjs';

const timeout = { timeout: 110_000 };
const status = { toolId: 'workspace.preview_status', input: {}, read: true };
const logs = { toolId: 'workspace.web_logs', input: { limit: 3 }, read: true };
const frame = tab => tab.frameLocator('iframe[title="React app preview"]');
const sentinel = /private-4410|fixture-password|secret-path|preview\.invalid|fixture-query|forged-report/;

// Exercise the generated React entry's own error boundary and the real frame
// reporter. No synthetic runtime reports or application logs stand in for it.
const app = `
  import { useState } from 'react';
  export default function App() {
    const [broken, fail] = useState(false);
    if (broken) throw new Error('render-crash-4410 token=private-4410');
    return <main>
      <button onClick={() => { throw new Error('crash-test-7731 https://preview.invalid/secret-path'); }}>Crash test</button>
      <button onClick={() => fail(true)}>Render crash</button>
      <button onClick={() => { void fetch('http://127.0.0.1:1/secret-path?key=fixture-query'); }}>Async crash</button>
      <button onClick={() => console.warn('desk-' + ++window.fixtureCount + ' password=fixture-password')}>Record</button>
    </main>;
  }
  window.fixtureCount = 0;
`;

function action(tab, tool, accept = () => true) {
  return tab.waitForResponse(response => {
    if (!response.ok() || !response.url().endsWith('/api/tools/call')) return false;
    const body = response.request().postDataJSON();
    return body?.tool === tool && accept(body.input);
  }, { timeout: 15_000 });
}

// Notes when the preview frame is added, removed or loaded, and whether each report the page
// receives came from the frame then on screen. Message text is never kept.
function recordPreviewFrames() {
  if (window !== window.top) return;
  const title = 'React app preview';
  const rows = window.previewFrameTrace = [];
  const note = row => { rows.push({ at: Math.round(performance.now()), ...row }); if (rows.length > 40) rows.shift(); };
  const shown = () => document.querySelector('iframe[title="' + title + '"]');
  const frames = nodes => [...nodes].flatMap(node => node instanceof Element
    ? [node, ...node.querySelectorAll('iframe')].filter(item => item.title === title) : []);
  new MutationObserver(changes => {
    for (const { addedNodes, removedNodes } of changes) {
      for (const _ of frames(removedNodes)) note({ event: 'frame removed' });
      for (const _ of frames(addedNodes)) note({ event: 'frame added' });
    }
  }).observe(document, { childList: true, subtree: true });
  document.addEventListener('load', event => {
    if (event.target instanceof HTMLIFrameElement && event.target.title === title) note({ event: 'frame loaded' });
  }, true);
  window.addEventListener('message', event => {
    if (event.data?.type !== 'jenzi:preview-runtime-error') return;
    const current = shown();
    note({ event: 'report received', kind: event.data.kind, frame: !!current,
      fromShownFrame: !!event.source && event.source === current?.contentWindow });
  });
}

// Observe the original fetch in the shell. Playwright's network events can miss
// a report even after the server accepts it.
function recordPreviewRequests() {
  if (window !== window.top) return;
  const requests = window.previewReportRequests = [];
  const fetch = window.fetch.bind(window);

  function reportFrom(input, body) {
    if (new URL(input?.url ?? input, location.href).pathname !== '/api/tools/call' || typeof body !== 'string') return;
    try {
      const request = JSON.parse(body);
      if (request.tool === 'workspace.preview_errors') return request.input.report;
    } catch { /* Leave other requests to the original fetch. */ }
  }

  window.fetch = async (input, init) => {
    const report = reportFrom(input, init?.body);
    if (!report) return fetch(input, init);
    const row = { report, status: 'unanswered' };
    requests.push(row);
    if (requests.length > 40) requests.shift();
    try {
      const response = await fetch(input, init);
      row.status = response.status;
      if (response.ok) {
        void response.clone().json().then(body => { row.delivery = body?.status; }, () => {});
      }
      return response;
    } catch (error) {
      row.status = 'failed';
      throw error;
    }
  };
}

// Keep only the test's event categories, never raw browser messages, locations or request URLs.
function observePreviewFaults(tab) {
  const events = [];
  const note = (source, kind) => {
    events.push({ source, kind });
    if (events.length > 40) events.shift();
  };
  tab.on('pageerror', error => {
    if (error.message.includes('crash-test-7731')) note('pageerror', 'error');
    if (/failed to fetch/i.test(error.message)) note('pageerror', 'unhandledrejection');
  });
  tab.on('console', message => {
    if (message.type() !== 'error') return;
    if (message.text().includes('crash-test-7731')) note('console', 'error');
    if (/failed to fetch/i.test(message.text())) note('console', 'unhandledrejection');
    if (message.text().includes('fixture-query') && message.text().includes('connect-src')) {
      note('console', 'securitypolicyviolation');
    }
  });
  return events;
}

async function diagnosePreview(t, tab, rendererEvents, waitingFor) {
  const trace = await tab.evaluate(() => ({
    now: Math.round(performance.now()),
    requests: window.previewReportRequests?.map(({ report, status, delivery }) => ({ kind: report.kind, status, delivery })),
    rows: window.previewFrameTrace,
  })).catch(() => 'page unavailable');
  t.diagnostic('preview trace: ' + JSON.stringify({ waitingFor, rendererEvents, shell: trace }));
}

async function waitForReport(t, tab, match, rendererEvents) {
  try {
    const receipt = await tab.waitForFunction(({ kind, messageIncludes }) =>
      window.previewReportRequests.find(({ report, delivery }) => delivery === 'accepted'
        && report.kind === kind && (messageIncludes === undefined || report.message.includes(messageIncludes))),
    match, { timeout: 15_000 });
    try { return (await receipt.jsonValue()).report; }
    finally { await receipt.dispose(); }
  } catch (error) {
    await diagnosePreview(t, tab, rendererEvents, match.kind);
    throw error;
  }
}

async function fixture(t, prepare) {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Web runtime', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  const saved = await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: { 'web/src/App.jsx': app } });
  const route = '/workspace?app=' + id + '&tab=preview';
  const tab = await browserTab(fx, '/agent-chat');
  await tab.addInitScript(recordPreviewFrames);
  await tab.addInitScript(recordPreviewRequests);
  await prepare?.(tab);
  const rendererEvents = observePreviewFaults(tab);
  try {
    await Promise.all([
      action(tab, 'workspace.preview_shown', input => input.visible),
      tab.goto(fx.url + route),
    ]);
  } catch (error) {
    await diagnosePreview(t, tab, rendererEvents, 'preview_shown');
    throw error;
  }
  const click = async (button, match, ...related) => {
    rendererEvents.length = 0;
    await tab.evaluate(() => { window.previewReportRequests.length = 0; });
    const [report] = await Promise.all([
      waitForReport(t, tab, match, rendererEvents),
      ...related.map(report => waitForReport(t, tab, report, rendererEvents)),
      frame(tab).getByRole('button', { name: button, exact: true }).click(),
    ]);
    return report;
  };
  async function inspect(step, target = tab) {
    const { results } = await fx.send(target, [step], 'Inspect this window’s live web preview.');
    return toolOutput(results[0], step.toolId);
  }
  return { fx, tab, read, route, saved, click, inspect };
}

test('the generated render boundary preserves the failing message and location for this window only', timeout, async t => {
  const { tab, click, inspect, saved } = await fixture(t);
  const report = await click('Render crash', { kind: 'render' });
  const fallback = frame(tab).getByTestId('kit-error-boundary');
  await fallback.waitFor();
  assert.doesNotMatch(await fallback.innerText(), sentinel);
  const current = await inspect(status);
  assert.equal(current.shownRevision, saved.revision.revisionId);
  const render = current.runtimeErrors.filter(row => row.kind === 'render');
  assert.equal(render.length, 1);
  assert.match(render[0].message, /render-crash-4410/);
  assert.match(render[0].stack, /:\d+:\d+/);
  assert.ok(Number.isFinite(Date.parse(render[0].at)));
  assert.doesNotMatch(JSON.stringify([report, current.runtimeErrors]), sentinel);
});

test('an uncaught click and failed fetch carry locations, timestamps and the actual CSP violation', timeout, async t => {
  const { tab, click, inspect } = await fixture(t);
  await tab.evaluate(() => window.postMessage({
    type: 'jenzi:preview-runtime-error', kind: 'error', message: 'forged-report',
  }, location.origin));
  const clickError = await click('Crash test', { kind: 'error' });
  // The repair notice moves the frame once the first report is accepted.
  await repairAction(tab).waitFor({ timeout: 15_000 });
  const rejection = await click('Async crash', { kind: 'unhandledrejection' }, { kind: 'securitypolicyviolation' });
  const { runtimeErrors } = await inspect(status);
  for (const [kind, message] of [['error', /crash-test-7731/], ['unhandledrejection', /failed to fetch/i],
    ['securitypolicyviolation', /connect-src/i]]) {
    const row = runtimeErrors.find(item => item.kind === kind);
    assert.ok(row, 'Missing browser report for ' + kind);
    assert.match(row.message, message);
    assert.ok(Number.isFinite(Date.parse(row.at)), kind + ' needs a timestamp');
    if (kind !== 'securitypolicyviolation') assert.match(row.stack, /:\d+:\d+/);
  }
  assert.doesNotMatch(JSON.stringify([clickError, rejection, runtimeErrors]), sentinel);
});

test('showing a web frame keeps its reporting stream connected', timeout, async t => {
  const { click, inspect } = await fixture(t, tab => tab.addInitScript(() => {
    if (window !== window.top) return;
    Reflect.deleteProperty(window, 'SharedWorker');
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (String(input) === '/api/workspace-events') {
        const { subscriptions } = JSON.parse(init.body);
        // Hold a replacement caused solely by a screenshot viewer becoming visible.
        if (subscriptions.some(item => item.topic === 'preview-shot' && item.previewVisible)) {
          return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
        }
      }
      return send(input, init);
    };
  }));
  await click('Crash test', { kind: 'error' });
  assert.ok((await inspect(status)).runtimeErrors.some(row => row.kind === 'error'));
});

test('workspace.web_logs tails redacted output only for this visible app and window', timeout, async t => {
  const { fx, tab, route, saved, click, inspect } = await fixture(t);
  for (let n = 1; n <= 5; n++) await click('Record', { kind: 'warn', messageIncludes: 'desk-' + n });
  const current = await inspect(logs);
  assert.equal(current.observed, true);
  assert.equal(current.shownRevision, saved.revision.revisionId);
  assert.deepEqual(current.logs.map(row => row.message.split(' ')[0]), ['desk-3', 'desk-4', 'desk-5']);
  assert.ok(current.logs.every(row => row.kind === 'warn' && Number.isFinite(Date.parse(row.at))));
  assert.doesNotMatch(JSON.stringify(current), sentinel);
  assert.deepEqual((await inspect(status)).runtimeErrors, [], 'Console warnings must not arm repair');
  const sibling = await fx.sibling(tab, route);
  await frame(sibling).getByText('Crash test', { exact: true }).waitFor();
  assert.deepEqual((await inspect(logs, sibling)).logs, []);
  await sibling.close();
  const other = await fx.call('apps.create', { name: 'Other site', platform: 'react' });
  const foreign = await fx.sibling(tab, '/workspace?app=' + other.id + '&tab=code');
  // The settings response can arrive before the destination has loaded its
  // workspace. Wait for the empty Code pane before installing the reply observer.
  await foreign.getByRole('tabpanel', { name: 'Code', exact: true })
    .getByText('No files yet', { exact: true }).waitFor();
  assert.deepEqual((await inspect(logs, foreign)).logs, []);
  const hidden = action(tab, 'workspace.preview_shown', input => input.visible === false);
  await tab.getByRole('tab', { name: 'Code', exact: true }).click();
  await hidden;
  assert.deepEqual((await inspect(logs)).logs, []);
  proveTool(t, logs.toolId, 'workspace');
});

test('reload after a render crash recovers the current preview even if the stream loses its first update', timeout, async t => {
  const { tab, saved, read, click } = await fixture(t);
  await click('Render crash', { kind: 'render' });
  await frame(tab).getByTestId('kit-error-boundary').waitFor();
  // Use the supported direct stream, leave its authenticated subscription
  // live on the server and withhold only the browser's initial update bytes.
  await tab.addInitScript(() => {
    if (window !== window.top) return;
    Reflect.deleteProperty(window, 'SharedWorker');
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (!response.url.endsWith('/api/workspace-events') || !response.ok) return response;
      const subscriptions = JSON.parse(args[1].body).subscriptions;
      if (!subscriptions.some(item => item.topic === 'preview')) return response;
      return new Response(response.body.pipeThrough(new TransformStream({
        transform() { window.fixtureUpdatesHeld = true; },
      })), { headers: response.headers });
    };
  });
  await tab.reload({ waitUntil: 'domcontentloaded' });
  await tab.waitForFunction(() => window.fixtureUpdatesHeld, undefined, { timeout: 10_000 });
  await frame(tab).getByText('Crash test', { exact: true }).waitFor({ timeout: 15_000 });
  for (const [name, tool] of [['Refresh preview', 'workspace.refresh_preview'], ['Run build', 'workspace.build']]) {
    await Promise.all([action(tab, tool), tab.getByRole('button', { name, exact: true }).click({ timeout: 10_000 })]);
  }
  assert.deepEqual((await read()).revision, saved.revision);
  await frame(tab).getByText('Crash test', { exact: true }).waitFor();
});
