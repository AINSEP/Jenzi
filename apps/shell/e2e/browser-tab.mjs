import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { setTimeout as sleep } from 'node:timers/promises';

const receiptHeader = 'x-jenzi-fixture-browser';
// Playwright's route handlers see a request before Chromium attaches its fetch
// metadata and HttpOnly cookie. Reduce the actual headers to flags immediately.
function receipt(headers, origin) {
  const has = name => Object.hasOwn(headers, name);
  const session = 'jenzi_session_' + new URL(origin).port + '=';
  return {
    launcher: has('x-jenzi-session'), bearer: has('authorization'),
    origin: headers.origin === origin, sameSite: headers['sec-fetch-site'] === 'same-origin',
    cookie: !!headers.cookie?.split(';').some(item => item.trim().startsWith(session)),
  };
}

function observeServer(context, origin) {
  const started = channel('http.server.request.start');
  const host = new URL(origin).host;
  function observe({ request, response }) {
    if (request.method !== 'POST' || request.headers.host !== host || !request.url?.startsWith('/api/')) return;
    // Read before local-access strips session credentials. The exact response
    // carries the receipt, even for concurrent calls and long-lived streams.
    response.setHeader(receiptHeader, JSON.stringify(receipt(request.headers, origin)));
  }
  started.subscribe(observe);
  context.once('close', () => started.unsubscribe(observe));
}

// Keep the fixture's sandbox, scripted model and egress restrictions. Only these
// two setup requests use launcher proof. The actual page has no header injector.
export async function browserTab(fixture, path = '/agent-chat', navigationOptions) {
  return fixture.page(path, navigationOptions, async context => {
    const endpoint = fixture.url + '/api/tools/call';
    // Do not leave a Playwright HTTP socket idle while Chromium exercises the flow.
    const headers = { ...fixture.sessionHeaders(), origin: fixture.url, 'sec-fetch-site': 'same-origin', connection: 'close' };
    for (const [tool, input] of [['settings.local_access.set', { mode: 'locked' }], ['settings.local_access.session', {}]]) {
      const response = await context.request.post(endpoint, { headers, data: { tool, input } });
      assert.equal(response.status(), 200, tool);
      await response.dispose();
    }
    const cookie = (await context.cookies(endpoint)).find(item => item.name.startsWith('jenzi_session_'));
    assert.ok(cookie?.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/api/');
    observeServer(context, fixture.url);
  });
}

/** A normal browser before the owner chooses to lock local access. */
export function openBrowserTab(fixture, path = '/agent-chat') {
  return fixture.page(path, undefined, context => observeServer(context, fixture.url));
}

function verify(flags, locked) {
  assert.equal(flags.launcher, false, 'Unexpected launcher credential');
  assert.equal(flags.bearer, false, 'Unexpected bearer credential');
  assert.equal(flags.origin, true, 'Origin did not match the shell');
  assert.equal(flags.sameSite, true, 'Expected Sec-Fetch-Site same-origin');
  if (locked) assert.equal(flags.cookie, true, 'Missing browser session');
}

export async function assertBrowserRequest(request, locked = true) {
  // response() resolves at headers, including the initial QR on an open NDJSON
  // stream. Reading the body would instead block on the later Stop action.
  const response = await request.response();
  const evidence = response?.headers()[receiptHeader];
  assert.ok(evidence, 'Missing incoming browser request receipt');
  verify(JSON.parse(evidence), locked);
}

// The desktop walk runs its HTTP server in another process. Chromium delivers
// final headers separately, sometimes before requestWillBeSent. Match by CDP id.
export async function observeBrowserTool(tab, origin, tool) {
  const cdp = await tab.context().newCDPSession(tab);
  const evidence = new Map();
  let target;
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (request.method !== 'POST' || request.url !== origin + '/api/tools/call' || !request.postData) return;
    try {
      if (JSON.parse(request.postData)?.tool === tool) target = requestId;
    } catch { /* An incomplete JSON payload cannot identify this request. */ }
  });
  cdp.on('Network.requestWillBeSentExtraInfo', ({ requestId, headers }) => {
    const normalized = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
    evidence.set(requestId, receipt(normalized, origin));
  });
  await cdp.send('Network.enable', { maxPostDataSize: 64_000 });
  return async request => {
    try {
      assert.equal(request.postDataJSON()?.tool, tool);
      const deadline = Date.now() + 4_000;
      while (!evidence.has(target) && Date.now() < deadline) await sleep(20);
      assert.ok(evidence.has(target), 'Missing final browser request metadata from Chromium');
      verify(evidence.get(target), true);
    } finally { await cdp.detach(); }
  };
}

/** Source downloads are in the header's "More actions" menu, under "Download source…". */
export async function openDownloads(tab) {
  if (await tab.getByRole('dialog', { name: 'Download source' }).count()) return;
  await tab.getByRole('button', { name: 'More actions', exact: true }).click();
  await tab.getByRole('menuitem', { name: 'Download source…', exact: true }).click();
}
