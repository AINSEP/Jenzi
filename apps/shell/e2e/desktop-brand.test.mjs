import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { sandboxShell } from './sandbox-shell.mjs';

const brandModule = new URL('../desktop-brand.mjs', import.meta.url);
const blackPng = fileURLToPath(new URL('../brand/jenzi-macos-black-1024.png', import.meta.url));
const blackIcns = new URL('../brand/Jenzi-black.icns', import.meta.url);
const require = createRequire(import.meta.url);

test('Jenzi desktop uses the black Dock PNG in every appearance', async () => {
  assert.ok(existsSync(brandModule), 'Desktop does not resolve and apply a Jenzi Dock PNG');
  const { applyDesktopDockIcon, desktopIconPath, desktopName } = await import(brandModule);
  assert.equal(desktopName, 'Jenzi');
  assert.equal(desktopIconPath, blackPng);
  for (const shouldUseDarkColors of [false, true]) {
    const paths = [];
    applyDesktopDockIcon({ nativeTheme: { shouldUseDarkColors }, dock: { setIcon: path => paths.push(path) } });
    assert.deepEqual(paths, [blackPng]);
  }
  const png = await readFile(blackPng);
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1024, 1024]);
});

test('Jenzi dev bundle names the macOS Dock item and uses the black ICNS', { skip: process.platform !== 'darwin' }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  await mkdir(scratchRoot, { recursive: true });
  const cache = await mkdtemp(join(scratchRoot, 'jenzi-bundle-'));
  t.after(() => rm(cache, { recursive: true, force: true }));

  const stockExecutable = require('electron');
  const inputs = { executable: stockExecutable, version: require('electron/package.json').version, cache };
  const prepare = existsSync(brandModule) ? (await import(brandModule)).prepareDesktopBundle : ({ executable }) => executable;
  const executable = prepare(inputs);
  const bundle = join(dirname(executable), '../..');
  const plist = join(bundle, 'Contents/Info.plist');
  const field = (file, name) => execFileSync('/usr/bin/plutil', ['-extract', name, 'raw', '-o', '-', file], { encoding: 'utf8' }).trim();
  assert.equal(field(plist, 'CFBundleName'), 'Jenzi', 'The running dev bundle still advertises Electron to the Dock');
  assert.equal(field(plist, 'CFBundleDisplayName'), 'Jenzi');
  assert.ok(field(plist, 'NSSpeechRecognitionUsageDescription'), 'The dev bundle needs a speech permission reason');
  assert.equal(basename(bundle), 'Jenzi.app');
  assert.equal(field(plist, 'CFBundleIconFile'), 'Jenzi-black.icns');
  assert.deepEqual(await readFile(join(bundle, 'Contents/Resources/Jenzi-black.icns')), await readFile(blackIcns));
  assert.equal(field(join(dirname(stockExecutable), '../Info.plist'), 'CFBundleName'), 'Electron');

  const first = await stat(executable);
  assert.equal(prepare(inputs), executable);
  const second = await stat(executable);
  assert.deepEqual([second.ino, second.mtimeMs], [first.ino, first.mtimeMs], 'An unchanged Electron and icon need no rebuild');
});

test('The Jenzi desktop command becomes the branded app and stops with it', {
  skip: process.platform !== 'darwin' || process.env.JENZI_TEST_LIVE_BRAND !== '1',
  timeout: 120_000,
}, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'jenzi-launch-'));
  const isolated = await sandboxShell(scratch);
  const command = spawn(require('electron'), ['desktop.mjs'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, JENZI_PORT: '5557', JENZI_PORT_RANGE: '5550-5559', JENZI_CDP_PORT: '5558',
      JENZI_ELECTRON_PROFILE: join(scratch, 'profile'), JENZI_SHELL_DATA_DIR: join(scratch, 'data') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  command.stdout.on('data', chunk => { output += chunk; });
  command.stderr.on('data', chunk => { output += chunk; });
  const started = () => /Jenzi desktop is running at http:\/\/127\.0\.0\.1:5557 \(PID (\d+),/.exec(output);
  t.after(() => {
    command.kill();
    isolated.restore();
  });
  for (let attempt = 0; !started() && attempt < 320; attempt++) {
    assert.equal(command.exitCode, null, output);
    await sleep(250);
  }
  assert.ok(started(), 'Desktop did not start on the isolated ports: ' + output);
  assert.equal(Number(started()[1]), command.pid, 'A launcher process is still waiting beside the app');
  assert.match(execFileSync('/bin/ps', ['-o', 'command=', '-p', String(command.pid)], { encoding: 'utf8' }),
    /Jenzi\.app\/Contents\/MacOS\//, 'The desktop command did not become the branded copy');
  assert.ok(command.kill('SIGTERM'), 'Could not stop the desktop command');
  for (let attempt = 0; command.exitCode === null && command.signalCode === null && attempt < 40; attempt++) await sleep(250);
  assert.equal(command.exitCode, 0, 'The stopped desktop did not quit cleanly');
});

test('a taken port is explained in a window, not only in the console', async () => {
  const { startFailureNotice } = await import(brandModule);
  const taken = Object.assign(new Error('Jenzi shell port 5410 is in use.'), { code: 'JENZI_SHELL_PORT_IN_USE' });
  assert.match(startFailureNotice(taken), /Quit it, then open Jenzi again\.[\s\S]*5410/);
  assert.equal(startFailureNotice(new Error('Something else')), undefined);
});
