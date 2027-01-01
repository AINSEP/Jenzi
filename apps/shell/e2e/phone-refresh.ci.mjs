import assert from 'node:assert/strict';
import { readdir, readFile, realpath, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertPlainExpoUrl, assertQrPort, nativeHeaders, openManifest, readQr, savePhoneFailure } from './phone-preview.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

// CI already ran npm ci for the locked starter. The real phone SDK is separate,
// so provision it in this disposable profile before measuring either QR start.
const path = 'mobile/src/App.tsx';
const before = 'JenziRefreshOriginal';
const after = 'JenziRefreshUpdated';
const screen = marker => `import { Text } from 'react-native';
export default function App() { return <Text>${marker}</Text>; }`;
const elapsed = start => Math.round(performance.now() - start);

async function waitUntil(done, timeout) {
  const deadline = performance.now() + timeout;
  while (!done() && performance.now() < deadline) await sleep(50);
}

async function checkedPanelMs(page, panel, revision, start) {
  const checked = panel.and(page.locator('[data-checked-revision=' + JSON.stringify(revision) + ']'));
  try {
    await checked.waitFor({ timeout: 15_000 });
    return elapsed(start);
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    // Preserve the reopen measurement even when the live panel never catches up.
    return null;
  }
}

async function bundle(url, platform) {
  const response = await fetch(url, { headers: nativeHeaders(platform), signal: AbortSignal.timeout(65_000) });
  const text = await response.text();
  assert.equal(response.status, 200, text.slice(0, 500));
  return { original: text.includes(before), updated: text.includes(after) };
}

// Register the actual bundle URL just as React Native's HMRClient does. Keep the
// socket open across the edit so a restarted process on the same port cannot pass.
function observe(qr, entry) {
  const socket = new WebSocket('ws://' + qr.host + '/hot');
  const events = { registered: false, error: null, updatedAt: null };
  socket.onopen = () => socket.send(JSON.stringify({ type: 'register-entrypoints', entryPoints: [entry.href] }));
  socket.onmessage = ({ data }) => {
    const frame = JSON.parse(data);
    if (frame.type === 'bundle-registered') events.registered = true;
    if (frame.type === 'error') events.error = frame.body?.type ?? 'Metro error';
    if (events.registered && frame.type === 'update' && data.includes(after)) events.updatedAt ??= performance.now();
  };
  socket.onerror = () => { events.error ??= 'HMR connection failed'; };
  socket.onclose = () => { events.error ??= 'HMR connection closed'; };
  return { events, socket };
}

test('a scripted assistant screen edit reaches real Metro HMR and both original native bundle URLs',
  { timeout: 570_000 }, async t => {
    assert.equal(process.env.GITHUB_ACTIONS, 'true');
    assert.equal(process.platform, 'linux');
    useFixturePorts(t, '5810-5819');
    const f = await actionFixture(t, { scratchRoot: process.env.RUNNER_TEMP, sandbox: true,
      selectFixtureModel: true, previewListeners: true });
    // The sandbox strips setup-node from PATH. Expose only its npm beside the sandboxed node.
    await symlink(await realpath(join(dirname(process.execPath), 'npm')), join(f.scratch, 'bin', 'npm'));
    const { id } = await f.call('apps.create', { name: 'Metro refresh', platform: 'linked' });
    const read = () => f.call('workspace.read_source', { id });
    const first = await f.call('workspace.save_file', { id, path, content: screen(before), revision: (await read()).revision });
    // The scripted model fixture waits for shell provider settings. The detached preview skips that boot.
    const page = await f.page('/workspace?app=' + id + '&tab=preview');
    const panel = page.getByRole('region', { name: 'Real phone preview' });
    const phone = page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Phone', exact: true });
    await phone.waitFor();
    // Listen first: the phone preview starts by itself once the download ends.
    let starts = 0;
    page.on('request', request => {
      if (request.url().endsWith('/api/tools/call') && request.method() === 'POST'
        && request.postDataJSON()?.tool === 'workspace.phone_preview') starts++;
    });
    const setupStart = performance.now();
    // Choosing the Phone face starts the download by itself.
    await phone.click();
    const downloading = page.locator('.expo-download');
    await downloading.waitFor();
    await downloading.waitFor({ state: 'detached', timeout: 380_000 });
    t.diagnostic(JSON.stringify({ stage: 'shared SDK setup', setupMs: elapsed(setupStart) }));
    async function timedQr(button, stage) {
      const start = performance.now();
      await button.click();
      const qr = await readQr(page, 240_000).catch(async error => {
        await saveFailure(stage).catch(problem => t.diagnostic('Could not save the phone failure: ' + problem.message));
        throw error;
      });
      assertPlainExpoUrl(qr);
      assertQrPort(qr);
      t.diagnostic(JSON.stringify({ stage, qrMs: elapsed(start), starts }));
      return qr;
    }
    function saveFailure(stage) {
      const profile = join(f.scratch, 'profile');
      return savePhoneFailure({ page, dir: process.env.JENZI_DESKTOP_SHOTS, sections: {
        'Failed stage': () => stage + ', phone starts requested: ' + starts,
        'Phone panel': () => panel.innerText({ timeout: 5_000 }),
        // No staged session folder means the start never got past preparing the app's files.
        'Phone session folders': async () => (await readdir(join(profile, 'expo', 'phone'))).join(', '),
        'Metro output and phone status': async () => {
          const toolId = 'workspace.phone_logs';
          const turn = await f.turn([{ toolId, input: {}, read: true }], id);
          return JSON.stringify(toolOutput(turn.results[0], toolId), null, 2).replaceAll('\\n', '\n');
        },
        'Server incidents': () => readFile(join(profile, 'observability', 'incidents.jsonl'), 'utf8'),
      } });
    }
    const qr = await timedQr(phone, 'cold');
    assert.equal(await panel.getAttribute('data-checked-revision'), first.revision.revisionId);
    const urls = {};
    for (const platform of ['android', 'ios']) {
      const { bundleUrl } = await openManifest(qr, platform);
      urls[platform] = bundleUrl;
      assert.deepEqual(await bundle(bundleUrl, platform), { original: true, updated: false });
    }
    const { socket, events } = observe(qr, urls.android);
    const measurements = { lazy: Object.fromEntries(Object.entries(urls)
      .map(([platform, url]) => [platform, url.searchParams.get('lazy')])) };
    try {
      await waitUntil(() => events.registered || events.error, 10_000);
      measurements.registeredBeforeEdit = events.registered;
      const start = performance.now();
      const toolId = 'workspace.write_files';
      const edit = await f.turn([{ toolId, input: { files: { [path]: screen(after) } } }], id);
      measurements.turnMs = elapsed(start);
      const saved = await read();
      const revision = saved.revision.revisionId;
      assert.equal(toolOutput(edit.results[0], toolId).revision, revision);
      assert.notEqual(revision, first.revision.revisionId);
      assert.equal(saved.files[path], screen(after));
      // The phone may receive a delta before Jenzi finishes both native bundle checks.
      async function observeBundles() {
        await waitUntil(() => events.updatedAt || events.error, 15_000);
        measurements.editToHmrMs = events.updatedAt === null ? null : Math.round(events.updatedAt - start);
        measurements.hmrRegistered = events.registered;
        measurements.hmrError = events.error;
        measurements.hmrConnected = socket.readyState === WebSocket.OPEN;
        for (const platform of ['android', 'ios']) {
          measurements[platform] = await bundle(urls[platform], platform);
        }
        measurements.editToBundleCheckMs = elapsed(start);
      }
      const [panelMs] = await Promise.all([checkedPanelMs(page, panel, revision, start), observeBundles()]);
      measurements.editToCheckedPanelMs = panelMs;
      measurements.sameQr = (await readQr(page, 5000)).href === qr.href;
      measurements.startsAcrossEdit = starts;
      measurements.currentPanel = await panel.getAttribute('data-checked-revision') === revision;
      t.diagnostic(JSON.stringify({ stage: 'edit', ...measurements }));
    } finally { socket.close(); }

    // Also measure the owner's former workaround on both red and green. Capture
    // the live result above first. A successful restart never counts as refresh.
    await panel.getByRole('button', { name: 'Stop phone preview' }).click();
    const show = panel.getByRole('button', { name: 'Show phone preview' });
    await show.waitFor();
    const reopened = await timedQr(show, 'reopen');
    const { bundleUrl } = await openManifest(reopened, 'android');
    const expected = { original: false, updated: true };
    assert.deepEqual(await bundle(bundleUrl, 'android'), expected);
    await panel.getByRole('button', { name: 'Stop phone preview' }).click();
    assert.deepEqual(measurements.android, expected, 'Android still serves the old screen after a chat edit');
    assert.deepEqual(measurements.ios, expected, 'iOS still serves the old screen after a chat edit');
    assert.ok(measurements.registeredBeforeEdit, 'Metro must register the existing Android bundle before the edit');
    assert.ok(measurements.hmrRegistered && measurements.hmrConnected);
    assert.equal(measurements.hmrError, null);
    assert.ok(measurements.editToHmrMs !== null, 'No live Metro delta contained the edited screen');
    assert.equal(measurements.startsAcrossEdit, 1);
    assert.notEqual(measurements.editToCheckedPanelMs, null, 'The checked panel did not reach the edited revision');
    assert.ok(measurements.sameQr && measurements.currentPanel, 'The original QR must report the synced revision');
  });
