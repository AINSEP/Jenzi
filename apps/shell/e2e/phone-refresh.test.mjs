import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { expoDependencies } from '../server/starter.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { assertPlainExpoUrl, assertQrPort, nativeHeaders } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const screen = 'mobile/src/App.tsx';
const old = 'mobile/src/obsolete/label.ts';
const added = 'mobile/src/cards/detail/label.ts';
const shared = 'core/messages/label.ts';
const photo = 'assets/photo.jpg';
const initial = 'export default function App() { return null; }';

// This CLI only serves its in-memory image. Like Expo it disables watching in CI.
// An HTTP request cannot pick up a disk edit that the watcher missed.
const watcher = scratch => `
const fs = require('node:fs');
const { join } = require('node:path');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
// ExpoMetroConfig uses the output override or the default OS temp store.
const store = process.env.EXPO_METRO_CACHE_OUTPUT_DIR || join(require('node:os').tmpdir(), 'metro-cache');
const cache = join(store, 'jenzi-fixture');
if (!cache.startsWith(${JSON.stringify(scratch + '/')})) throw new Error('Metro cache escaped the isolated profile');
const warm = fs.existsSync(cache);
fs.mkdirSync(require('node:path').dirname(cache), { recursive: true });
fs.writeFileSync(cache, 'transform');
const watching = !process.env.CI;
const read = path => fs.existsSync('../' + path) ? fs.readFileSync('../' + path, 'utf8') : null;
let image;
let asset;
function refresh() {
  asset = fs.existsSync('../${photo}') ? fs.readFileSync('../${photo}') : null;
  image = { pid: process.pid, watching, warm, screen: read('${screen}'), old: read('${old}'),
    added: read('${added}'), shared: read('${shared}'), hooks: fs.statSync('../core/hooks.ts').mtimeMs };
}
if (watching) for (const dir of ['src', '../core', '../assets']) fs.watch(dir, { recursive: true }, refresh);
refresh();
require('node:http').createServer((req, res) => {
  const platform = req.headers['expo-platform'];
  if (req.url === '/assets/photo.jpg' && asset) {
    res.setHeader('Content-Type', 'image/jpeg');
    return res.end(asset);
  }
  if (req.url === '/status') return res.end('packager-status:running');
  if (req.url === '/' && platform) return res.end(JSON.stringify({
    launchAsset: { url: 'http://127.0.0.1:' + port + '/index.bundle?platform=' + platform },
  }));
  if (req.url === '/index.bundle?platform=' + platform) return res.end(JSON.stringify(image));
  if (req.url === '/index.bundle?platform=' + platform + '&resolver.jenziCheck=1') {
    fs.appendFileSync(${JSON.stringify(join(scratch, 'rechecks'))}, platform + '\\n');
    return res.end(JSON.stringify(image));
  }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log('Waiting on http'));
`;

async function phone(t, { linked = false, initialAsset } = {}) {
  useFixturePorts(t, '5800-5809');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
    selectFixtureModel: true, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Live cards', platform: linked ? 'linked' : 'expo' });
  const read = () => f.call('workspace.read_source', { id });
  const base = await f.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    [screen]: initialAsset ? "import { Image } from 'react-native'; export default function App() { return <Image source={require('../../assets/photo.jpg')} />; }" : initial,
    [old]: 'export const stale = true;', ...(!linked && { 'core/hooks.ts': 'export {};' }),
  }, ...(initialAsset && { assets: { [photo]: initialAsset.toString('base64') } }) });
  await fakeExpoInstall(join(f.profile, 'expo', 'sdk-' + expoDependencies.expo), { cli: watcher(f.scratch) });
  if (linked) await fakeExpoInstall(join(f.profile, 'expo', 'linked-sdk-' + expoDependencies.expo), { linked, cli: watcher(f.scratch) });
  const action = async action => {
    const toolId = 'workspace.phone_qr';
    return toolOutput((await f.turn([{ toolId, input: { action } }], id)).results[0], toolId);
  };
  async function start() {
    const response = await f.request('workspace.phone_preview', { id }, 'application/x-ndjson', t.signal);
    assert.equal(response.status, 200, response.ok ? undefined : await response.text());
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let line = '';
    while (!line.includes('\n')) {
      const { value, done } = await reader.read();
      assert.equal(done, false, 'Phone session ended before returning a QR');
      line += value;
    }
    const qr = new URL(JSON.parse(line.split('\n')[0]).url);
    assertPlainExpoUrl(qr);
    assertQrPort(qr);
    const image = async () => {
      const result = await fetch('http://127.0.0.1:' + qr.port + '/index.bundle?platform=android',
        { headers: nativeHeaders('android'), signal: AbortSignal.timeout(5000) });
      assert.equal(result.status, 200);
      return result.json();
    };
    return Object.assign(image, { origin: 'http://127.0.0.1:' + qr.port });
  }
  return { f, id, read, start, action, base };
}

test('a chat edit and an approved deletion reach one watched phone session, including new nested folders',
  { timeout: 90_000 }, async t => {
    const { f, id, read, start, action, base } = await phone(t);
    const image = await start();
    try {
      const before = await image();
      assert.equal(before.screen, initial);
      assert.equal(before.old, base.files[old]);
      const rechecks = join(f.scratch, 'rechecks');
      await assert.rejects(readFile(rechecks), { code: 'ENOENT' }, 'Startup must fetch the original bundle URLs');
      const files = {
        [screen]: "import { label } from './cards/detail/label'; export default function App(){ return label; }",
        [added]: "export { label } from '../../../../core/messages/label';",
        [shared]: 'export const label = "Live nested greeting";',
      };
      const write = 'workspace.write_files';
      const edit = await f.turn([{ toolId: write, input: { files } }], id);
      toolOutput(edit.results[0], write);
      const remove = 'workspace.delete_files';
      const deletion = await f.turn([{ toolId: remove, input: { paths: [old] } }], id, {
        onApproval: ({ html }) => {
          assert.ok(html.includes(old));
          return 'approve';
        },
      });
      assert.equal(deletion.approvals, 1);
      assert.deepEqual(toolOutput(deletion.results[0], remove).deleted, [old]);
      const saved = await read();
      assert.equal(saved.files[old], undefined);
      for (const [path, content] of Object.entries(files)) assert.equal(saved.files[path], content);
      let next = await image();
      const deadline = performance.now() + 5000;
      while (next.watching && (next.old || !next.shared || !next.added || next.screen === initial) && performance.now() < deadline) {
        await sleep(75);
        next = await image();
      }
      assert.deepEqual(next, { ...before, watching: true, screen: files[screen], added: files[added], shared: files[shared], old: null });
      assert.deepEqual(await action('status'), { status: 'ready', stale: false, revision: saved.revision.revisionId });
      assert.deepEqual((await readFile(rechecks, 'utf8')).trim().split('\n').slice(-2), ['android', 'ios'],
        'Recheck both native bundles independently of the phone HMR graph');
    } finally { await action('stop'); }
  });

test('an ordinary stop and start retains this app’s Metro transform cache', { timeout: 60_000 }, async t => {
  const { start, action } = await phone(t);
  const cold = await start();
  try { assert.equal((await cold()).warm, false); }
  finally { await action('stop'); }
  const warm = await start();
  try { assert.equal((await warm()).warm, true); }
  finally { await action('stop'); }
});

test('a Both phone serves the replacement JPEG from the same live Metro session', { timeout: 90_000 }, async t => {
  const fixture = name => readFile(new URL('./fixtures/asset-' + name + '.jpg', import.meta.url));
  const before = await fixture('red');
  const after = await fixture('blue');
  const { f, id, read, start, action } = await phone(t, { linked: true, initialAsset: before });
  const bundle = await start();
  try {
    const pid = (await bundle()).pid;
    const served = async () => {
      const response = await fetch(bundle.origin + '/' + photo);
      assert.equal(response.headers.get('content-type'), 'image/jpeg');
      return Buffer.from(await response.arrayBuffer());
    };
    assert.deepEqual(await served(), before);
    const { revision } = await read();
    await f.call('workspace.write_files', { id, revision, assets: { [photo]: after.toString('base64') } });
    let bytes = await served();
    const deadline = performance.now() + 5000;
    while (!bytes.equals(after) && performance.now() < deadline) {
      await sleep(75);
      bytes = await served();
    }
    assert.deepEqual(bytes, after);
    assert.equal((await bundle()).pid, pid);
  } finally { await action('stop'); }
});
