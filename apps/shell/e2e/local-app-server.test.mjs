import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect, Server } from 'node:net';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';

const toolId = 'workspace.local_server';
const entry = 'server/worker.ts';
const start = { action: 'start', entry };
const lan = '192.168.50.29';
const timeout = { timeout: 150_000 };
const step = input => ({ toolId, input });
const region = tab => tab.getByRole('region', { name: 'Local app server' });

// Record the actual bind request. CI never opens even an approved port on a physical network.
function watchBinds(t) {
  const addresses = [];
  const listen = Server.prototype.listen;
  t.mock.method(Server.prototype, 'listen', function (...args) {
    const [options] = args;
    if (typeof options === 'string' || options?.path) return listen.apply(this, args);
    const object = typeof options === 'object';
    const host = object ? options.host : args[1];
    if (host === lan) {
      addresses.push(host);
      if (object) args[0] = { ...options, host: '127.0.0.1' };
      else args[1] = '127.0.0.1';
    } else assert.ok(['127.0.0.1', '::1', 'localhost'].includes(host), 'Unexpected non-loopback listener');
    return listen.apply(this, args);
  });
  return addresses;
}

async function fixture(t) {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true,
    shellOptions: { localServerLanAddress: () => lan } });
  let contacts = 0;
  const trap = createServer((_, res) => { contacts++; res.end(); });
  trap.listen(0, '127.0.0.1');
  await once(trap, 'listening');
  t.after(() => { trap.closeAllConnections(); trap.close(); });
  const { id } = await fx.call('apps.create', { name: 'Room relay', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    'web/src/App.jsx': 'export default function App() { return <main>Players</main>; }',
    'server/forbidden.ts': 'import { readFile } from "node:fs/promises"; export default { fetch: readFile };',
    [entry]: `
      const players: string[] = [];
      export default {
        async fetch(request: Request) {
          if (request.method === "POST") players.push(await request.text());
          let blocked = false;
          try { await fetch("http://127.0.0.1:${trap.address().port}/private", {mode: "no-cors"}); }
          catch { blocked = true; }
          return Response.json({
            players, blocked, node: "process" in globalThis || "require" in globalThis,
            dom: "document" in globalThis, auth: request.headers.has("authorization") || request.headers.has("cookie")
          });
        }
      };`,
  } });
  const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
  const run = async (input, page = tab) => {
    const { results } = await fx.send(page, [step(input)], 'Manage this app’s room server.');
    return toolOutput(results[0], toolId);
  };
  return { fx, id, read, tab, run, contacts: () => contacts, addresses: watchBinds(t) };
}

async function closesListener(url, stop) {
  const { hostname, port } = new URL(url);
  assert.equal(hostname, '127.0.0.1');
  const signal = AbortSignal.timeout(15_000);
  const socket = connect(Number(port), hostname);
  try {
    await once(socket, 'connect', { signal });
    // Observe shutdown on an established connection before probing the port.
    await Promise.all([once(socket, 'close', { signal }), stop()]);
    const probe = connect(Number(port), hostname);
    try {
      await assert.rejects(once(probe, 'connect', { signal }), { code: 'ECONNREFUSED' });
    } finally {
      probe.destroy();
    }
  } finally {
    socket.destroy();
  }
}

test('a saved Web handler runs without host or credential access and its workspace owns Stop and disconnect',
  timeout, async t => {
    const { fx, tab, run, read, contacts } = await fixture(t);
    const before = await read();
    const opened = await run(start);
    assert.equal(opened.running, true);
    assert.ok(opened.sessionId);
    const url = new URL(opened.url);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.notEqual(url.origin, fx.url);
    assert.ok(url.pathname.length >= 24, 'Room requests need an unguessable path');
    assert.equal((await fetch(url.origin)).ok, false, 'Unauthenticated root must not route to the app');
    const server = region(tab);
    await server.getByText(/127\.0\.0\.1/).waitFor();
    for (const [player, players] of [['Ada', ['Ada']], ['Lin', ['Ada', 'Lin']]]) {
      const response = await fetch(url, { method: 'POST', body: player, redirect: 'error',
        headers: { authorization: 'Bearer fixture', cookie: 'owner=fixture' }, signal: AbortSignal.timeout(8000) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { players, blocked: true, node: false, dom: false, auth: false });
    }
    assert.equal(contacts(), 0, 'The untrusted worker reached another listener');
    assert.deepEqual(await read(), before);
    const other = await fx.call('apps.create', { name: 'Other room', platform: 'react' });
    const foreign = await fx.sibling(tab, '/workspace?app=' + other.id + '&tab=code');
    const cross = await fx.send(foreign, [step({ action: 'status' }), step({ action: 'stop', sessionId: opened.sessionId })],
      'Inspect this workspace and try a stale session.');
    assert.equal(toolOutput(cross.results[0], toolId).running, false);
    assert.ok(!JSON.stringify(cross.results).includes(opened.url));
    assert.equal((await run({ action: 'status' })).sessionId, opened.sessionId);
    // Stop server is in the header's "More actions" menu.
    await closesListener(url, async () => {
      await tab.getByRole('button', { name: 'More actions', exact: true }).click();
      await tab.getByRole('menuitem', { name: 'Stop server', exact: true }).click();
    });
    assert.equal((await run({ action: 'status' })).running, false);
    const next = await run(start);
    assert.notEqual(next.sessionId, opened.sessionId);
    await closesListener(next.url, () => tab.close());
    proveTool(t, toolId, 'workspace');
  });

test('invalid entries and commands cannot create a listener, and host shutdown closes a live listener',
  timeout, async t => {
    const { fx, tab, run } = await fixture(t);
    const attempts = [{ entry: '../worker.ts' }, { entry: 'web/src/App.jsx' }, { entry: 'server/forbidden.ts' },
      { command: 'node server/worker.ts' }, { host: '0.0.0.0' }, { env: { HOST: '0.0.0.0' } }];
    const denied = await fx.send(tab, attempts.map(extra => step({ ...start, ...extra })), 'Try these invalid server settings.');
    for (const result of denied.results) assert.equal(result.isError, true);
    assert.equal((await run({ action: 'status' })).running, false);
    const opened = await run(start);
    assert.equal(opened.running, true);
    await closesListener(opened.url, () => fx.restartShell());
  });

test('only a separate LAN request and the owning tab’s approval may expose the saved room handler',
  timeout, async t => {
    const { fx, tab, run, addresses } = await fixture(t);
    async function decide(name) {
      const turn = fx.send(tab, [step({ ...start, access: 'lan' })], 'Let phones on my home network join this room.');
      const card = approvalCard(tab);
      await Promise.race([card.waitFor({ timeout: 20_000 }),
        turn.then(() => assert.fail('The server request finished without a LAN card'))]);
      const review = await card.innerText();
      assert.match(review, /LAN|local network|home network/i);
      assert.ok(review.includes(lan) && review.includes(entry), 'Show the interface and entry before binding');
      assert.deepEqual(addresses, []);
      await answerApproval(tab, name);
      const { results } = await turn;
      await card.waitFor({ state: 'detached' });
      return results[0];
    }
    const declined = await decide('Deny');
    assert.match(JSON.stringify(declined), /denied|declined|deny/i);
    assert.deepEqual(addresses, []);
    assert.equal((await run({ action: 'status' })).running, false);
    const approved = toolOutput(await decide('Allow once'), toolId);
    assert.equal(approved.running, true);
    assert.deepEqual(addresses, [lan]);
    const local = new URL(approved.url);
    assert.equal(local.hostname, lan);
    local.hostname = '127.0.0.1';
    assert.equal((await fetch(local, { redirect: 'error' })).status, 200);
    await closesListener(local, () => run({ action: 'stop', sessionId: approved.sessionId }));
  });

test('the shell serves known pages and refuses filesystem paths as pages', timeout, async t => {
  const { url, sessionHeaders } = await actionFixture(t, { sandbox: true });
  const visit = path => fetch(url + path, { headers: { ...sessionHeaders(), accept: 'text/html' } });
  assert.equal((await visit('/workspace?app=fixture')).status, 200);
  assert.equal((await visit('/local-files/downloads/report.html')).status, 404);
});
