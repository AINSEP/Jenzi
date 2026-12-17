import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { assertPlainExpoUrl, assertQrPort, readQr } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const toolId = 'workspace.phone_qr';
const step = action => ({ toolId, input: { action } });

// Only the Expo executable is a fixture. Record what the real runner launched and
// which native bundles it fetched, independently of the assistant's status reply.
const metro = log => `
const fs = require('node:fs');
const record = event => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(event) + '\\n');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]);
const source = fs.readFileSync('src/App.tsx', 'utf8');
record({ event: 'start', args, port, source, host: process.env.REACT_NATIVE_PACKAGER_HOSTNAME });
require('node:http').createServer((req, res) => {
  const platform = req.headers['expo-platform'];
  if (req.url === '/status') return res.end('packager-status:running');
  if (req.url === '/' && platform) return res.end(JSON.stringify({
    launchAsset: { url: 'http://127.0.0.1:' + port + '/index.bundle?platform=' + platform },
  }));
  if (req.url === '/index.bundle?platform=' + platform) {
    record({ event: 'bundle', platform });
    return res.end(source);
  }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log('Waiting on http', args.includes('--clear') ? 'cold fixture' : 'warm fixture'));
`;

test('the assistant starts and restarts one owner-approved phone preview, clearing Metro only on restart',
  { timeout: 105_000 }, async t => {
    useFixturePorts(t, '5770-5779');
    const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
      selectFixtureModel: true, previewListeners: true });
    const { id } = await f.call('apps.create', { name: 'Pocket Steps', platform: 'expo' });
    const read = () => f.call('workspace.read_source', { id });
    const path = 'mobile/src/App.tsx';
    const source = 'export default function App() { return null; }';
    const first = await f.call('workspace.write_files', { id, revision: (await read()).revision,
      files: { [path]: source, 'core/hooks.ts': 'export {};' } });
    const sdk = join(f.profile, 'expo', 'sdk-' + expoDependencies.expo);
    const log = join(f.scratch, 'metro.jsonl');
    await writeFile(log, '');
    const events = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
    const starts = async () => (await events()).filter(row => row.event === 'start');
    async function action(name, decision) {
      const before = await starts();
      const result = await f.turn([step(name)], id, { onApproval: decision && (async ({ html }) => {
        assert.match(html, /Pocket Steps/);
        assert.match(html, /LAN|local network|Wi-Fi/i);
        assert.deepEqual(await starts(), before, 'Metro started before owner approval');
        return decision;
      }) });
      assert.equal(result.approvals, decision ? 1 : 0);
      const output = toolOutput(result.results[0], toolId);
      assert.doesNotMatch(JSON.stringify(output), /exp:\/\/|https?:\/\/|"token"/i);
      return output;
    }

    assert.equal((await action('start')).status, 'sdk-required');
    await assert.rejects(readFile(join(sdk, '.installed')), { code: 'ENOENT' });
    await fakeExpoInstall(sdk, { cli: metro(log) });
    const missing = await action('start');
    assert.equal(missing.status, 'unavailable');
    assert.match(missing.message, /approval.*unavailable.*chat/i);
    assert.doesNotMatch(JSON.stringify(missing), /denied|declined/i);
    assert.deepEqual(await events(), []);
    assert.equal((await action('status')).status, 'stopped');
    assert.equal((await action('start', 'deny')).status, 'declined');
    assert.deepEqual(await events(), []);
    assert.equal((await action('status')).status, 'stopped');

    let page;
    try {
      assert.equal((await action('start', 'approve')).status, 'ready');
      assert.deepEqual(await action('status'), { status: 'ready', revision: first.revision.revisionId, stale: false });
      const nextSource = source + '\n// Saved after the first QR';
      // Ordinary edits now refresh in place. A native dependency change still needs a restart.
      const manifest = JSON.parse(first.files['mobile/package.json']);
      manifest.dependencies = { 'react-native': expoDependencies['react-native'] };
      await f.call('workspace.write_files', { id, revision: first.revision, files: {
        [path]: nextSource, 'mobile/package.json': JSON.stringify(manifest),
      } });
      const current = await read();
      assert.notEqual(current.revision.revisionId, first.revision.revisionId);
      assert.equal((await action('restart', 'deny')).status, 'declined');
      assert.deepEqual(await action('status'), { status: 'ready', revision: first.revision.revisionId, stale: true });
      assert.equal((await starts()).length, 1);
      assert.equal((await action('restart', 'approve')).status, 'ready');
      assert.deepEqual(await action('status'), { status: 'ready', revision: current.revision.revisionId, stale: false });
      const runs = await starts();
      assert.equal(runs.length, 2);
      assert.deepEqual(runs.map(run => run.source), [source, nextSource]);
      assert.deepEqual(runs.map(run => run.args.includes('--clear')), [false, true]);
      assert.deepEqual((await events()).map(row => row.platform ?? row.event),
        ['start', 'android', 'ios', 'start', 'android', 'ios']);
      const logs = await f.turn([{ toolId: 'workspace.phone_logs', input: {}, read: true }], id);
      const tail = toolOutput(logs.results[0], 'workspace.phone_logs');
      assert.equal(tail.running, true);
      assert.match(tail.logs, /cold fixture/);
      assert.doesNotMatch(tail.logs, /warm fixture/);
      proveTool(t, 'workspace.phone_logs', 'workspace');

      page = await f.page('/workspace?app=' + id + '&tab=preview');
      const qr = await readQr(page, 15_000);
      assertPlainExpoUrl(qr);
      assertQrPort(qr);
      assert.equal(qr.host, runs[1].host + ':' + runs[1].port);
      const panel = page.getByRole('region', { name: 'Real phone preview' });
      assert.equal(await panel.getAttribute('data-checked-revision'), current.revision.revisionId);
      assert.equal((await starts()).length, 2, 'Viewing the approved QR relaunched Metro');
    } finally {
      assert.equal((await action('stop')).status, 'stopped');
    }
    await page.getByRole('img', { name: 'Phone preview QR code' }).waitFor({ state: 'hidden' });
    assert.equal((await action('status')).status, 'stopped');
    proveTool(t, toolId, 'workspace');
  });
