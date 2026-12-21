import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertBrowserRequest } from './browser-tab.mjs';
import { connectBridge } from './fixtures/phone-bridge.mjs';
import { phoneDev } from './fixtures/phone-dev.mjs';
import { phonePng, phoneSource } from './fixtures/phone-runtime.mjs';

const privateText = /ghp_a{36}|\/Users\/owner/;

async function report(t, { unavailable = false, browser = false } = {}) {
  const fx = await phoneDev(t, { source: phoneSource, browser });
  const { tab, panel } = fx;
  const { cwd } = await fx.start();
  if (unavailable) await writeFile(join(cwd, 'capture-unavailable'), '');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const composer = dock.locator('textarea.jini-composer-input');
  const draft = 'Only change the pricing display.';
  await composer.fill(draft);
  const uploads = [], turns = [], captureRequests = [];
  tab.on('request', request => {
    if (request.method() !== 'POST') return;
    const url = new URL(request.url());
    if (url.pathname === '/api/attachments') { uploads.push(url); captureRequests.push(request); }
    if (url.pathname === '/api/tools/call' && request.postDataJSON().input?.action === 'capture') captureRequests.push(request);
    if (url.pathname === '/api/tools/call' && request.postDataJSON().tool === 'agent.reply.start') turns.push(url);
  });

  // Connect after the preview is already visible. Neither refreshing nor opening DevTools
  // should be necessary to observe logs emitted by the newly connected app.
  const phone = await fx.connect(unavailable ? 'ios' : 'android');
  await panel.getByRole('log').filter({ hasText: 'Fetching the trolley' }).waitFor({ timeout: 15_000 });
  const crash = panel.getByRole('alert').filter({ hasText: 'Missing trolley price' });
  await crash.filter({ hasText: 'calculateSubtotal' }).waitFor({ timeout: 10_000 });
  assert.doesNotMatch(await panel.innerText(), privateText);
  const captures = join(cwd, 'captures.log');
  await assert.rejects(readFile(captures), { code: 'ENOENT' }, 'Connecting or crashing captured the phone silently');
  assert.deepEqual(uploads, []);
  assert.equal(await composer.inputValue(), draft);

  await panel.getByRole('button', { name: 'Send to assistant', exact: true }).click();
  const chip = dock.getByTestId('attachment-chip');
  if (unavailable) {
    await tab.getByText(/(?:attach|add|drop|paste).{0,50}screenshot|screenshot.{0,50}(?:attach|add|drop|paste)/i)
      .first().waitFor({ timeout: 10_000 });
    assert.equal(await chip.count(), 0);
    assert.deepEqual(uploads, []);
  } else {
    await chip.waitFor({ timeout: 10_000 });
    assert.equal(await chip.getAttribute('data-attachment-kind'), 'image');
    assert.deepEqual(uploads.map(url => url.origin), [new URL(tab.url()).origin]);
    const directory = join(fx.profile, 'uploads');
    const files = (await readdir(directory, { recursive: true })).filter(file => /\.png$/i.test(file));
    assert.equal(files.length, 1);
    assert.equal(await readFile(join(directory, files[0]), 'base64'), phonePng, 'The phone image must reach Jini unchanged');
  }
  assert.equal(await readFile(captures, 'utf8'), phone.target + '\n', 'Capture once, on the intended phone only');
  if (browser) {
    assert.equal(captureRequests.length, 2);
    for (const request of captureRequests) await assertBrowserRequest(request);
  }
  const text = await composer.inputValue();
  for (const item of [draft, 'Fetching the trolley', 'Missing trolley price', 'calculateSubtotal']) {
    assert.ok(text.includes(item), 'Composer is missing ' + item);
  }
  assert.doesNotMatch(text, privateText);
  assert.ok(!text.includes(phonePng), 'The screenshot belongs in the attachment tray');
  assert.deepEqual(turns, [], 'Only the owner sends the prepared draft');
}

test('a connected phone logs live and one owner click stages the crash, stack, logs and screenshot',
  { timeout: 90_000 }, t => report(t));

test('a locked browser gets live phone logs and can draft a redacted crash report with its screenshot',
  { timeout: 90_000 }, t => report(t, { browser: true }));

test('when the phone cannot capture an image, keep the diagnostics and offer manual attachment',
  { timeout: 90_000 }, t => report(t, { unavailable: true }));

test('a real Expo dev client sends its startup exception, component stack and screenshot without an inspector',
  { timeout: 90_000 }, async t => {
    const fx = await phoneDev(t, { source: phoneSource });
    const original = (await fx.call('workspace.read_source', { id: fx.id })).files;
    const { cwd, port } = await fx.start();
    const phone = await connectBridge(t, { cwd, port });
    const { panel, tab } = fx;
    const crash = panel.getByRole('alert').filter({ hasText: phone.receipt.message });
    await crash.filter({ hasText: 'calculateSubtotal' }).waitFor({ timeout: 10_000 });
    assert.match(await crash.innerText(), /TrolleyScreen/);
    await panel.getByRole('button', { name: /Birch.*iOS/i }).waitFor({ timeout: 10_000 });
    const log = await panel.getByRole('log').innerText();
    assert.match(log, /Fetching the trolley/);
    assert.match(log, /Only one trolley left/);
    assert.doesNotMatch(await panel.innerText(), privateText);
    // A second local client still has no authority to take over the host channel.
    const intruder = new WebSocket('ws://127.0.0.1:' + port + '/_expo/plugins/jenzi-phone/host');
    t.after(() => intruder.close());
    const signal = AbortSignal.timeout(5000);
    const denied = once(intruder, 'close', { signal });
    const [event] = await once(intruder, 'message', { signal });
    assert.deepEqual(Object.keys(JSON.parse(event.data)), ['challenge']);
    intruder.send(JSON.stringify({ proof: Buffer.alloc(64).toString('base64') }));
    await denied;
    const relay = await readFile(join(cwd, 'modules/jenzi-phone/relay.cjs'), 'utf8');
    assert.doesNotMatch(relay, /BEGIN PRIVATE KEY/);
    assert.doesNotMatch(await readFile(join(cwd, 'jenzi-phone-dev.js'), 'utf8'), /BEGIN PRIVATE KEY|\/host\b/);
    assert.equal(phone.captures, 0);
    assert.deepEqual(phone.received, []);
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await panel.getByRole('button', { name: 'Send to assistant', exact: true }).click();
    await dock.getByTestId('attachment-chip').waitFor({ timeout: 10_000 });
    assert.equal(phone.captures, 1);
    assert.deepEqual(phone.received.map(frame => frame.type), ['capture']);
    const directory = join(fx.profile, 'uploads');
    const pngs = (await readdir(directory, { recursive: true })).filter(file => /\.png$/i.test(file));
    assert.equal(pngs.length, 1);
    assert.equal(await readFile(join(directory, pngs[0]), 'base64'), phonePng);
    const draft = await dock.locator('textarea.jini-composer-input').inputValue();
    assert.ok(draft.includes(phone.receipt.message));
    assert.match(draft, /TrolleyScreen/);
    assert.doesNotMatch(draft, privateText);
    assert.ok(!draft.includes(phonePng));
    assert.deepEqual((await fx.call('workspace.read_source', { id: fx.id })).files, original);
    for (const path of ['index.js', 'src/App.tsx']) {
      assert.equal(await readFile(join(cwd, path), 'utf8'), original['mobile/' + path]);
    }
  });
