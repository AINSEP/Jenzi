import assert from 'node:assert/strict';

// A detached frame, a service worker or another app must never supply a receipt.
function ownerOperation(reply, page, url) {
  if (page.isClosed() || reply.url() !== url + '/api/tools/call') return;
  const request = reply.request();
  if (request.method() !== 'POST' || request.serviceWorker() || request.isNavigationRequest()) return;
  try {
    if (request.frame() === page.mainFrame()) return request.postDataJSON();
  } catch { /* The request lost its frame or did not carry a JSON operation. */ }
}

/** The Phone face downloads the SDK by itself. Wait for that in the current app, without starting anything. */
export async function waitForPhoneSdk({ page, result, id, url, timeoutMs = 105_000 }) {
  const here = new URL(page.url());
  assert.equal(here.origin, url);
  assert.equal(here.searchParams.get('app'), id);
  // Read the server's state: the panel can leave the page before its own last check.
  const read = () => page.evaluate(async id => (await fetch('/api/tools/call', { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'workspace.expo_download', input: { id, action: 'status' } }) })).json(), id);
  const end = Date.now() + timeoutMs;
  for (let status = await read(); status.state !== 'installed'; status = await read()) {
    assert.notEqual(status.state, 'failed', 'The Expo SDK download failed');
    assert.ok(Date.now() < end, 'The Expo SDK download did not finish: ' + status.state);
    await page.waitForTimeout(500);
  }
  result.evidence.push('Expo SDK · downloaded without a click');
  result.sdkReadyFor = id;
}

/** The download may never finish. Keep bounded HTTP stage evidence even on that path. */
export function observePhoneSetup({ page, result, url }) {
  const stages = new Set(['workspace.preview', 'workspace.expo_download', 'workspace.phone_preview']);
  const recorded = new Set();
  page.on('response', reply => {
    const payload = ownerOperation(reply, page, url);
    if (!stages.has(payload?.tool)) return;
    const line = payload.tool + ' HTTP ' + reply.status();
    if (recorded.size < 12 && !recorded.has(line)) {
      recorded.add(line);
      result.evidence.push(line);
    }
  });
}
