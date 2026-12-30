import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

// Test network policy from inside the untrusted app in both types of sandbox.
// A failed fetch alone is inconclusive (CORS or a stopped listener also fail).
const client = `
  const root = document.getElementById('root');
  root.innerHTML = '<input aria-label="Room"><button>Join room</button><output>Ready</output>';
  const output = root.querySelector('output');
  document.addEventListener('securitypolicyviolation', event => {
    if (event.effectiveDirective === 'connect-src') output.textContent = 'Blocked by CSP';
  });
  root.querySelector('button').onclick = async () => {
    output.textContent = 'Waiting';
    try {
      const response = await fetch(root.querySelector('input').value, { credentials: 'omit', redirect: 'error' });
      output.textContent = (await response.json()).greeting;
    } catch {
      if (output.textContent === 'Waiting') output.textContent = 'Fetch failed';
    }
  };
`;
const entry = 'server/worker.ts';
const handler = 'export default { fetch() { return Response.json({ greeting: "Room joined" }); } };';
const toolId = 'workspace.local_server';
const route = id => '/workspace?app=' + id + '&tab=preview';
const secureFixture = 'https://preview-network.example.test/room';

async function room(fx, platform) {
  const { id } = await fx.call('apps.create', { name: 'Room ' + platform, platform });
  const { revision } = await fx.call('workspace.read_source', { id });
  const main = platform === 'linked' ? 'web/src/main.tsx' : 'web/src/main.jsx';
  await fx.call('workspace.write_files', { id, revision, files: { [main]: client, [entry]: handler } });
  return id;
}

async function probe(tab, url, result) {
  const app = tab.frameLocator('iframe[title="React app preview"],iframe[title="React web preview"]');
  await app.getByLabel('Room', { exact: true }).fill(url);
  await app.getByRole('button', { name: 'Join room' }).click();
  await app.getByText(result, { exact: true }).waitFor({ timeout: 10_000 });
}

function waitForPreviewTool(tab, id, toolId, matches = () => true) {
  return tab.waitForResponse(response => {
    if (!response.ok() || !response.url().endsWith('/api/tools/call')) return false;
    const { tool, input } = response.request().postDataJSON();
    return tool === toolId && input.id === id && matches(response, input);
  }, { timeout: 18_000 });
}

async function refresh(tab, id) {
  const refreshed = waitForPreviewTool(tab, id, 'workspace.refresh_preview').then(response => response.json());
  const offered = waitForPreviewTool(tab, id, 'workspace.preview', async response => {
    const [build, view] = await Promise.all([refreshed, response.json()]);
    return Boolean(build.artifact && view.artifact?.key === build.artifact.key);
  }).then(response => response.json());
  // Starting or stopping the room also publishes a view, which can be shown
  // before the forced refresh replaces its iframe.
  const shown = waitForPreviewTool(tab, id, 'workspace.preview_shown', async (_, input) =>
    input.visible && input.leaseVersion === (await offered).leaseVersion);
  await Promise.all([refreshed, offered, shown, tab.getByRole('button', { name: 'Refresh preview', exact: true }).click()]);
}

for (const platform of ['react', 'linked']) {
  test(platform + ' Preview allows secure network requests and revokes its active room on Stop', { timeout: 140_000 }, async t => {
    useFixturePorts(t, '5760-5769');
    const fx = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: true });
    let hits = 0;
    const otherPort = createServer((_, res) => {
      hits++;
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ greeting: 'Wrong listener' }));
    });
    otherPort.listen(0, '127.0.0.1');
    await once(otherPort, 'listening');
    t.after(() => { otherPort.closeAllConnections(); otherPort.close(); });
    const trap = 'http://127.0.0.1:' + otherPort.address().port + '/unauthorized';
    const id = await room(fx, platform);
    const tab = await browserTab(fx, route(id));
    async function manage(input) {
      const { results } = await fx.send(tab, [{ toolId, input }], 'Manage the room for this app.');
      return toolOutput(results[0], toolId);
    }
    await probe(tab, trap, 'Blocked by CSP');
    const opened = await manage({ action: 'start', entry });
    assert.equal(opened.running, true);
    const endpoint = new URL(opened.url);
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.notEqual(endpoint.port, String(otherPort.address().port));
    // Refresh through the real Preview path, without restarting the room.
    await refresh(tab, id);
    await probe(tab, opened.url, 'Room joined');
    await probe(tab, trap, 'Blocked by CSP');
    const foreign = await fx.sibling(tab, route(await room(fx, 'react')));
    await probe(foreign, opened.url, 'Blocked by CSP');
    await foreign.close();
    await manage({ action: 'stop', sessionId: opened.sessionId });
    await refresh(tab, id);
    await probe(tab, opened.url, 'Blocked by CSP');
    assert.equal(hits, 0);
    await tab.route(secureFixture, request => request.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' }, json: { greeting: 'Secure room joined' },
    }));
    await probe(tab, secureFixture, 'Secure room joined');

    const frame = tab.locator('iframe[title="React app preview"],iframe[title="React web preview"]');
    const app = frame.contentFrame();
    const policy = platform === 'react'
      ? await app.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
      : (await tab.request.get(await frame.getAttribute('src'))).headers()['content-security-policy'];
    assert.match(policy, /(?:^|; )connect-src https: wss:(?: |;)/);
    for (const directive of ['img', 'media', 'font', 'script', 'style', 'frame']) {
      const sources = policy.split('; ').find(part => part.startsWith(directive + '-src ')).split(' ');
      assert.ok(sources.includes('https:'), directive + '-src allows HTTPS');
      assert.ok(!sources.includes('http:'), directive + '-src blocks unrestricted HTTP');
    }
    assert.equal(await app.locator('body').evaluate(() => window.origin), 'null');
  });
}
