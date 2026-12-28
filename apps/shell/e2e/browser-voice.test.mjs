import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeMonoWav } from '@jini-ai/voice/desktop';
import { actionFixture } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';

const options = { timeout: 80_000 };
const visible = { timeout: 12_000 };
// The mic only answers a real primary press, which a bare synthetic event is not.
const primary = { isPrimary: true, button: 0 };
const endpoint = '/api/speech';
const sandbox = { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true };
const headers = url => ({ origin: url, 'sec-fetch-site': 'same-origin' });
const audio = samples => ({ action: 'transcribe', pcm: Buffer.from(samples.buffer).toString('base64') });

test('the default shell exposes local speech capability without a desktop bridge or any recording', options, async t => {
  const fx = await actionFixture(t, sandbox);
  const tab = await browserTab(fx);
  assert.equal(await tab.evaluate(() => typeof window.jenziVoice), 'undefined');
  const result = await tab.context().request.post(fx.url + endpoint, {
    data: { action: 'availability' }, headers: headers(fx.url),
  });
  assert.equal(result.status(), 200);
  const availability = await result.json();
  assert.equal(typeof availability.available, 'boolean');
  if (process.platform !== 'darwin') {
    assert.equal(availability.available, false);
    assert.equal(availability.reason, 'unsupported-platform:' + process.platform);
  }
});

test('only bounded mono audio from the owner browser reaches the local WAV transcriber', options, async t => {
  const calls = [];
  const speechPort = {
    async isAvailable() { return { available: true }; },
    async transcribe({ wavBuffer }) { calls.push(Buffer.from(wavBuffer)); return { text: 'local speech', elapsedMs: 2 }; },
  };
  const fx = await actionFixture(t, { ...sandbox, shellOptions: { speechPort } });
  const tab = await browserTab(fx);
  const url = fx.url + endpoint;
  const post = (data, extra) => tab.context().request.post(url, { headers: { ...headers(fx.url), ...extra }, data });
  const samples = Float32Array.of(0, .25, -.25);
  const valid = audio(samples);
  assert.equal((await fetch(url, { method: 'POST', headers: { ...headers(fx.url), 'content-type': 'application/json' },
    body: JSON.stringify(valid) })).status, 403, 'A locked shell must require the session cookie');
  for (const extra of [{ origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { authorization: 'Bearer invalid' }]) {
    assert.equal((await post(valid, extra)).status(), 403);
  }
  for (const invalid of [{ ...valid, pcm: '!' }, { ...valid, pcm: '' }, { ...valid, pcm: 'AQ==' },
    audio(Float32Array.of(NaN)), audio(Float32Array.of(Infinity))]) {
    assert.equal((await post(invalid)).status(), 400);
  }
  assert.equal((await post(audio(new Float32Array(16_000 * 60 + 1)))).status(), 413);
  assert.equal(calls.length, 0);
  const result = await post(valid);
  assert.equal(result.status(), 200);
  assert.equal((await result.json()).text, 'local speech');
  assert.deepEqual(calls, [Buffer.from(encodeMonoWav({ samples, sampleRate: 16_000 }))]);
});

test('a first speech request can reach macOS consent while denial and missing language assets stay blocked', options, async t => {
  let reason = 'speech-recognition-not-authorized:not-determined';
  let transcriptions = 0;
  const speechPort = {
    async isAvailable() { return { available: false, reason }; },
    async transcribe() { transcriptions++; return { text: 'after consent', elapsedMs: 1 }; },
  };
  const fx = await actionFixture(t, { ...sandbox, shellOptions: { speechPort } });
  const tab = await browserTab(fx);
  const post = data => tab.context().request.post(fx.url + endpoint, { headers: headers(fx.url), data });
  const check = async () => (await (await post({ action: 'availability' })).json()).available;
  const recording = audio(Float32Array.of(.25, -.25));
  assert.equal(await check(), true);
  assert.equal(transcriptions, 0, 'An availability probe must never request consent');
  assert.equal((await post(recording)).status(), 200);
  for (reason of ['speech-recognition-not-authorized:denied', 'speech-recognition-not-authorized:restricted',
    'on-device-recognition-unavailable', 'no-recognizer-for-locale']) {
    assert.equal(await check(), false);
    assert.equal((await post(recording)).status(), 503);
  }
  assert.equal(transcriptions, 1);
});

/** Replace hardware only. The browser decodes real mono WAV data and the shell receives the resulting samples. */
async function fakeMicrophone(tab) {
  const samples = Float32Array.from({ length: 1600 }, (_, index) => index % 32 < 16 ? .25 : -.25);
  await tab.addInitScript(wav => {
    const probe = window.micProbe = { starts: 0, stops: 0, recordings: 0 };
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (!constraints.audio || constraints.video) throw new Error('Expected audio only');
      if (++probe.starts === 2) await new Promise(resolve => { probe.grant = resolve; });
      return { getTracks: () => [{ stop: () => { probe.stops++; } }] };
    };
    window.MediaRecorder = class {
      state = 'inactive';
      mimeType = 'audio/wav';
      start() { this.state = 'recording'; probe.recordings++; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable({ data: new Blob([Uint8Array.from(wav)], { type: this.mimeType }) });
        this.onstop();
      }
    };
  }, Array.from(encodeMonoWav({ samples, sampleRate: 16_000 })));
}

test('browser push to talk stages one local transcript and discards late microphone permission', options, async t => {
  const calls = [];
  const speechPort = {
    async isAvailable() { return { available: true }; },
    async transcribe({ wavBuffer }) { calls.push(Buffer.from(wavBuffer)); return { text: 'local speech', elapsedMs: 2 }; },
  };
  const fx = await actionFixture(t, { ...sandbox, shellOptions: { speechPort }, selectFixtureModel: true });
  const tab = await browserTab(fx);
  await fakeMicrophone(tab);
  await tab.reload();
  const draft = tab.locator('textarea.jini-composer-input');
  if (!await draft.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await draft.fill('Typed first');
  const mic = tab.locator('button.jini-push-to-talk');
  await mic.waitFor(visible);
  await tab.waitForFunction(() => document.querySelector('button.jini-push-to-talk')?.disabled === false, null, visible);
  assert.equal(await tab.evaluate(() => window.micProbe.starts), 0);
  const uploads = [], unexpected = [];
  tab.on('request', req => {
    if (req.method() !== 'POST') return;
    if (req.url() === fx.url + endpoint && req.postDataJSON().action === 'transcribe') uploads.push(req);
    if (new URL(req.url()).origin !== fx.url || (req.url().endsWith('/api/tools/call') &&
      req.postDataJSON().tool === 'agent.reply.start')) unexpected.push(new URL(req.url()).origin);
  });
  await mic.dispatchEvent('pointerdown', primary);
  await tab.waitForFunction(() => window.micProbe.recordings === 1, null, visible);
  await mic.dispatchEvent('pointerup', primary);
  await tab.waitForFunction(() => document.querySelector('textarea')?.value === 'Typed first local speech', null, visible);
  assert.equal(uploads.length, 1);
  await assertBrowserRequest(uploads[0]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].toString('ascii', 0, 4), 'RIFF');
  assert.equal(calls[0].readUInt32LE(24), 16_000);
  assert.equal(calls[0].readUInt16LE(22), 1);
  assert.ok(calls[0].readInt16LE(44) > 0 && calls[0].readInt16LE(44 + 32) < 0);
  await mic.dispatchEvent('pointerdown', primary);
  await tab.waitForFunction(() => Boolean(window.micProbe.grant), null, visible);
  await mic.dispatchEvent('pointerup', primary);
  await tab.evaluate(() => window.micProbe.grant());
  await tab.waitForFunction(() => window.micProbe.stops === 2, null, visible);
  assert.equal(await tab.evaluate(() => window.micProbe.recordings), 1);
  assert.equal(await draft.inputValue(), 'Typed first local speech');
  assert.equal(calls.length, 1);
  assert.equal(uploads.length, 1);
  assert.deepEqual(unexpected, []);
});

test('each hold that produces no text shows its own reason beside the composer', options, async t => {
  const failures = ['speech-recognition-not-authorized:denied', 'No speech detected', 'Unclear: my private words'];
  const speechPort = {
    async isAvailable() { return { available: true }; },
    async transcribe() { throw new Error(failures.shift()); },
  };
  const fx = await actionFixture(t, { ...sandbox, shellOptions: { speechPort }, selectFixtureModel: true });
  const tab = await browserTab(fx);
  await fakeMicrophone(tab);
  await tab.reload();
  const draft = tab.locator('textarea.jini-composer-input');
  if (!await draft.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const mic = tab.locator('button.jini-push-to-talk');
  await mic.waitFor(visible);
  const reason = text => tab.getByRole('alert').filter({ hasText: text });
  const hold = async recordings => {
    await mic.dispatchEvent('pointerdown', primary);
    await tab.waitForFunction(count => window.micProbe.recordings === count, recordings, visible);
    await mic.dispatchEvent('pointerup', primary);
  };
  await hold(1);
  await reason('Jenzi is not allowed to use speech recognition.').waitFor(visible);
  // The second microphone request stays open, as it does behind the browser's permission prompt.
  await mic.dispatchEvent('pointerdown', primary);
  await tab.waitForFunction(() => Boolean(window.micProbe.grant), null, visible);
  await mic.dispatchEvent('pointerup', primary);
  await reason('the button was released before the microphone opened').waitFor(visible);
  await tab.evaluate(() => window.micProbe.grant());
  await tab.waitForFunction(() => window.micProbe.stops === 2, null, visible);
  await hold(2);
  await reason('No speech was heard.').waitFor(visible);
  await hold(3);
  const last = reason('macOS could not recognize that recording.');
  await last.waitFor(visible);
  assert.equal(await tab.getByText('my private words').count(), 0, 'Recognized speech reached the page through an error');
  const dismiss = last.getByRole('button', { name: 'Dismiss', exact: true });
  await dismiss.focus();
  await dismiss.press('Enter');
  await last.waitFor({ ...visible, state: 'detached' });
  // Removing the pressed button must not drop keyboard focus on the page.
  assert.equal(await tab.evaluate(() => document.activeElement?.matches('textarea.jini-composer-input') &&
    document.activeElement.checkVisibility()), true, 'Dismiss left focus outside the composer');
});
