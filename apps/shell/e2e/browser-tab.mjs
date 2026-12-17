import assert from 'node:assert/strict';

// Keep the fixture's sandbox, scripted model and egress restrictions. Only these
// two setup requests use launcher proof. The actual page has no header injector.
export async function browserTab(fixture, path = '/agent-chat', navigationOptions) {
  return fixture.page(path, navigationOptions, async context => {
    const endpoint = fixture.url + '/api/tools/call';
    const headers = { ...fixture.sessionHeaders(), origin: fixture.url, 'sec-fetch-site': 'same-origin' };
    for (const [tool, input] of [['settings.local_access.set', { mode: 'locked' }], ['settings.local_access.session', {}]]) {
      const response = await context.request.post(endpoint, { headers, data: { tool, input } });
      assert.equal(response.status(), 200, tool);
      await response.dispose();
    }
    const cookie = (await context.cookies(endpoint)).find(item => item.name.startsWith('jenzi_session_'));
    assert.ok(cookie?.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/api/');
  });
}

/** A normal browser before the owner chooses to lock local access. */
export function openBrowserTab(fixture, path = '/agent-chat') {
  return fixture.page(path, undefined, async () => {});
}

export async function assertBrowserRequest(request, locked = true) {
  const headers = await request.allHeaders();
  assert.ok(!Object.hasOwn(headers, 'x-jenzi-session'), 'Unexpected launcher credential');
  assert.ok(!Object.hasOwn(headers, 'authorization'), 'Unexpected bearer credential');
  assert.equal(headers.origin, new URL(request.url()).origin);
  assert.equal(headers['sec-fetch-site'], 'same-origin');
  if (locked) assert.ok(headers.cookie?.includes('jenzi_session_'), 'Missing browser session');
}
