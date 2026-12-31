import { pageTool } from './shell-tools.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { sandboxShell } from './sandbox-shell.mjs';

const require = createRequire(import.meta.url);
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const port = Number(process.env.JENZI_PORT ?? 5470);
const cdpPort = Number(process.env.JENZI_E2E_CDP_PORT ?? 5479);
const url = 'http://127.0.0.1:' + port;
const visible = { timeout: 8_000 };
// The mic only answers a real primary press, which a bare synthetic event is not.
const primary = { isPrimary: true, button: 0 };

async function desktop(t) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const scratch = await mkdtemp(join(scratchRoot, 'voice-electron-'));
  const sandbox = await sandboxShell(scratch);
  const bootstrap = join(scratch, 'desktop-fixture.mjs');
  const speechLog = join(scratch, 'speech.log');
  const desktopEntry = new URL('../desktop.mjs', import.meta.url);
  await writeFile(bootstrap, `
    import { appendFile } from 'node:fs/promises';
    import * as desktop from ${JSON.stringify(desktopEntry.href)};
    if (desktop.startDesktop) void desktop.startDesktop({ speechPort: {
      async isAvailable() { return { available: true }; },
      async transcribe({ wavBuffer }) {
        const wav = Buffer.from(wavBuffer);
        if (wav.length !== 50 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.readUInt32LE(24) !== 16_000) {
          throw new Error('Wrong fixture WAV');
        }
        await appendFile(${JSON.stringify(speechLog)}, 'received\\n');
        await new Promise(resolve => setTimeout(resolve, 250));
        await appendFile(${JSON.stringify(speechLog)}, 'completed\\n');
        return { text: 'fixture transcript', elapsedMs: 0 };
      },
    } }).catch(error => { console.error(error); process.exit(1); });
  `);
  const noExternal = process.env.JENZI_E2E_REPO_LOCAL === '1' ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : [];
  const child = spawn(require('electron'), [bootstrap, ...noExternal], { stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, JENZI_PORT: String(port), JENZI_CDP_PORT: String(cdpPort), JENZI_PORT_RANGE: process.env.JENZI_PORT_RANGE ?? '5470-5479',
    JENZI_SHELL_DATA_DIR: join(scratch, 'workspace'), JENZI_ELECTRON_PROFILE: join(scratch, 'profile'),
  } });
  sandbox.restore();
  let output = '';
  let browser;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  t.after(async () => {
    await browser?.close();
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await Promise.race([exited, sleep(5_000, undefined, { ref: false })]);
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
  });
  for (let i = 0; i < 75 && !output.includes('Jenzi desktop is running at') && child.exitCode === null; i++) await sleep(200);
  assert.match(output, /Jenzi desktop is running at/, output);
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + cdpPort, { timeout: 10_000 });
  // The desktop reports it is running before its window has finished loading the shell.
  const shellPage = () => browser.contexts()[0].pages().find(page => page.url().startsWith(url));
  for (let i = 0; i < 75 && !shellPage(); i++) await sleep(200);
  const page = shellPage();
  assert.ok(page, 'The isolated Jenzi shell window did not open');
  await page.getByRole('link', { name: 'Apps', exact: true }).first().waitFor(visible);
  await page.setViewportSize({ width: 1440, height: 950 });
  return { page, speechLog };
}

test('Only the shell has the speech port', { timeout: 120_000 }, async t => {
  const { page } = await desktop(t);
  assert.equal(await page.evaluate(() => typeof window.jenziVoice), 'object', 'The Electron shell has no speech bridge');
  const result = await page.evaluate(async () => {
    const enabled = await window.jenziVoice.isAvailable();
    return { enabled, result: await window.jenziVoice.transcribe({ samples: [0, .25, -.25], sampleRate: 16_000 }) };
  });
  assert.equal(result.enabled.available, true);
  assert.equal(result.result.text, 'fixture transcript', 'Bounded PCM did not reach the injected transcriber as WAV');
  await assert.rejects(page.evaluate(() => window.jenziVoice.transcribe({ samples: [0, 1], sampleRate: 1 })), /sample rate/i);
  const frames = await page.evaluate(() => new Promise(resolve => {
    addEventListener('message', event => {
      if (event.source !== frame.contentWindow || !event.data?.voiceProbe) return;
      frame.remove();
      resolve(event.data.voiceProbe);
    });
    const frame = document.createElement('iframe');
    frame.sandbox = 'allow-scripts';
    frame.srcdoc = '<script>parent.postMessage({voiceProbe:typeof window.jenziVoice},"*")</script>';
    document.body.appendChild(frame);
  }));
  assert.equal(frames, 'undefined', 'Sandboxed plugin content received the bridge');
  const { id } = await pageTool(page, 'apps.create', { name: 'Voice fixture preview', platform: 'react' });
  const opened = page.context().waitForEvent('page');
  await page.evaluate(id => window.jenziPreview.open(id), id);
  const preview = await opened;
  await preview.waitForURL('**/live-preview?app=*', visible);
  assert.equal(await preview.evaluate(() => typeof window.jenziVoice), 'undefined', 'Preview received the speech bridge');
});

test('Holding the mic appends to an unsent draft', { timeout: 120_000 }, async t => {
  const { page, speechLog } = await desktop(t);
  await page.addInitScript(() => {
    window.voiceFixture = { mode: 'allow', stops: 0, starts: 0, graphs: 0 };
    navigator.mediaDevices.getUserMedia = async () => {
      const fixture = window.voiceFixture;
      fixture.starts++;
      if (fixture.mode === 'deny') throw new DOMException('Fixture permission denied', 'NotAllowedError');
      if (fixture.mode === 'late') await new Promise(resolve => { fixture.allow = resolve; });
      return { getTracks: () => [{ stop: () => { fixture.stops++; } }] };
    };
    window.AudioContext = class {
      sampleRate = 16_000;
      state = 'running';
      createMediaStreamSource() {
        window.voiceFixture.graphs++;
        return { connect() {} };
      }
      createScriptProcessor() { return { connect() {
        this.onaudioprocess({ inputBuffer: { getChannelData: () => Float32Array.of(0, .25, -.25) } });
      }, disconnect() {} }; }
      async close() { this.state = 'closed'; }
    };
  });
  await page.reload();
  const toggle = page.getByRole('button', { name: 'Toggle assistant', exact: true });
  const draft = page.locator('textarea.jini-composer-input');
  if (!await draft.isVisible()) await toggle.click();
  let sends = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool === 'agent.reply.start') sends++;
  });
  const mic = page.locator('button.jini-push-to-talk');
  await mic.waitFor(visible).catch(error => assert.fail('The composer has no push-to-talk mic button: ' + error.message.split('\n')[0]));
  await page.waitForFunction(() => !document.querySelector('button.jini-push-to-talk')?.disabled, null, visible);
  await draft.fill('Typed first');
  const hold = () => mic.dispatchEvent('pointerdown', primary);
  const release = () => mic.dispatchEvent('pointerup', primary);
  await hold();
  await page.waitForFunction(() => window.voiceFixture.graphs === 1, null, visible);
  await release();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Typed first fixture transcript', null, visible);
  assert.equal(sends, 0);
  if (process.env.JENZI_E2E_SCREENSHOTS) await page.screenshot({ path: join(process.env.JENZI_E2E_SCREENSHOTS, 'chat-mic.png'), fullPage: true });

  await page.evaluate(() => { window.voiceFixture.mode = 'deny'; });
  await hold();
  await page.waitForFunction(() => window.voiceFixture.starts === 2, null, visible);
  await release();
  assert.equal(await draft.inputValue(), 'Typed first fixture transcript');

  await page.evaluate(() => { window.voiceFixture.mode = 'late'; });
  await hold();
  await page.waitForFunction(() => typeof window.voiceFixture.allow === 'function', null, visible);
  await release();
  await page.evaluate(() => window.voiceFixture.allow());
  await page.waitForFunction(() => window.voiceFixture.stops === 2, null, visible);
  assert.equal(await draft.inputValue(), 'Typed first fixture transcript');
  assert.equal(await page.evaluate(() => window.voiceFixture.graphs), 1, 'Late permission created a recording graph');
  assert.equal(await readFile(speechLog, 'utf8'), 'received\ncompleted\n', 'Denial or late permission transcribed audio');

  await page.evaluate(() => { window.voiceFixture.mode = 'allow'; });
  await hold();
  await page.waitForFunction(() => window.voiceFixture.graphs === 2, null, visible);
  await release();
  await toggle.click();
  await toggle.click();
  await draft.fill('New draft');
  await page.waitForFunction(() => window.voiceFixture.stops === 3, null, visible);
  for (let i = 0; i < 80 && (await readFile(speechLog, 'utf8')).split('completed').length < 3; i++) await sleep(100);
  assert.equal(await readFile(speechLog, 'utf8'), 'received\ncompleted\nreceived\ncompleted\n');
  assert.equal(await draft.inputValue(), 'New draft');

  // A tap of Space types a space. A hold records, and appends to the draft without that space.
  await draft.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Space');
  assert.equal(await draft.inputValue(), 'New draft ');
  assert.equal(await page.evaluate(() => window.voiceFixture.graphs), 2, 'A tap of Space started the mic');
  await draft.fill('New draft');
  await page.keyboard.down('Space');
  await page.waitForFunction(() => window.voiceFixture.graphs === 3, null, visible);
  await page.keyboard.up('Space');
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'New draft fixture transcript', null, visible);
  assert.equal(sends, 0);
});
