import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./device.sh', import.meta.url));

function fixture(t, app = 'sample') {
  const root = mkdtempSync(join(tmpdir(), 'phone-qa-device-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  const dir = join(root, 'out', 'android', app);
  mkdirSync(join(dir, 'shots'), { recursive: true });
  mkdirSync(work);
  writeFileSync(join(work, 'state-android-' + app + '.env'), 'url=exp://localhost\n');
  const stub = (command, body) => writeFileSync(join(root, command), '#!/bin/sh\n' + body, { mode: 0o755 });
  stub('adb', 'case "$*" in *"logcat -d"*) echo "fixture log unavailable" >&2; exit 2 ;; *screencap*) echo image ;; esac');
  stub('maestro', 'case "$*" in *dismiss.yaml) echo "fixture dismissal failed" >&2; exit 2 ;; esac');
  stub('sleep', 'exit 0');
  // Keep the finish stage from touching anything outside this fixture.
  stub('pkill', 'exit 0');
  stub('find', 'exit 0');
  function stage(name) {
    return spawnSync('bash', [script, 'android', '--stage', name, app], {
      encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, PATH: root + delimiter + process.env.PATH, QA_MAESTRO_BIN_DIR: root,
        QA_OUT: join(root, 'out'), QA_WORK: work, QA_CACHE: join(root, 'cache'),
        QA_DATA: join(root, 'data'), DEVICE: 'fixture' },
    });
  }
  return { dir, stage, stub };
}

test('a broken dismiss flow fails the open stage even when the device can take screenshots', t => {
  const { stage } = fixture(t);
  const result = stage('open');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /fixture dismissal failed/);
});

test('a failed device log fails the finish stage and retains cleanup output', t => {
  const { stage, dir } = fixture(t);
  writeFileSync(join(dir, 'log_start'), '2025-01-01 00:00:00');
  const result = stage('finish');
  assert.equal(result.status, 1, result.stderr);
  assert.match(readFileSync(join(dir, 'device.log'), 'utf8'), /fixture log unavailable/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')).finished, true);
});

test('a failed opening screenshot survives a successful dismissal and second screenshot', t => {
  const { stage, stub, dir } = fixture(t);
  stub('adb', 'case "$*" in *screencap*) if [ -f "$QA_WORK/ready" ]; then echo image; else exit 1; fi ;; esac');
  stub('maestro', 'touch "$QA_WORK/ready"');
  const result = stage('open');
  assert.equal(result.status, 1, result.stderr);
  assert.match(readFileSync(join(dir, 'shots', '01-opened.png'), 'utf8'), /image/);
});

test('a missing final screenshot fails the stage without losing the result', t => {
  const { stage, stub, dir } = fixture(t);
  stub('adb', 'case "$*" in *screencap*) exit 1 ;; esac');
  const result = stage('finish');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')).finished, true);
});

test('the probe still checks dismissal after its list appears', t => {
  const { stage } = fixture(t, 'probe');
  const result = stage('first-screen');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /fixture dismissal failed/);
});
