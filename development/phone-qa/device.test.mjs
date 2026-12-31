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

function stage(t, name, { fail = '', app = 'stillwave', serial = 'fixture' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-device-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'android', app, 'shots'), { recursive: true });
  writeFileSync(join(dir, 'state-android-' + app + '.env'), "began=0\nurl=exp://localhost:8090\nserve_pid=''\n");
  for (const [bin, script] of Object.entries({
    sleep: ':', pkill: ':', find: ':',
    adb: `case "$*" in
      devices) printf 'List of devices attached\\n' ;;
      *screencap*) printf 'screen' ;;
      *logcat*) [ "$QA_FIXTURE_FAIL" != log ] ;;
    esac`,
    maestro: `case "$*" in
      *dismiss.yaml) [ "$QA_FIXTURE_FAIL" != dismiss ] ;;
      *.ready.yaml) [ "$QA_FIXTURE_FAIL" != ready ] ;;
    esac`,
  })) writeFileSync(join(dir, bin), '#!/bin/sh\n' + script + '\n', { mode: 0o700 });
  if (name === 'finish') writeFileSync(join(dir, 'android', app, 'log_start'), '2026-01-01 00:00:00');
  return spawnSync('bash', [script, 'android', '--stage', name, app], {
    encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env.PATH,
      QA_OUT: dir, QA_DATA: dir, QA_CACHE: dir, QA_WORK: dir, DEVICE: serial, QA_FIXTURE_FAIL: fail },
  });
}

test('non-probe first-screen stage fails a missing Stillwave screen assertion', t => {
  assert.equal(stage(t, 'first-screen', { fail: 'ready' }).status, 1);
});

test('opening fails when the dismiss flow fails', t => {
  assert.equal(stage(t, 'open', { fail: 'dismiss' }).status, 1);
});

test('failure collecting either device log fails the stage', t => {
  assert.equal(stage(t, 'finish', { fail: 'log' }).status, 1);
  assert.equal(stage(t, 'device-logs', { fail: 'log' }).status, 1);
});

test('Android boot requires a connected device', t => {
  assert.equal(stage(t, 'boot', { serial: '' }).status, 1);
});

test('Maestro is given four minutes to start its driver', t => {
  const { dir, stage, stub } = fixture(t);
  const seen = join(dir, 'driver-timeout.txt');
  stub('maestro', `printf '%s' "$MAESTRO_DRIVER_STARTUP_TIMEOUT" > '${seen}'`);
  stage('open');
  assert.equal(readFileSync(seen, 'utf8'), '240000');
});

test('a failed probe dismissal stays fatal if a later readiness check and dismissal succeed', t => {
  const { stage, stub } = fixture(t, 'probe');
  stub('maestro', `case "$*" in
    *.ready.yaml) if [ ! -f "$QA_WORK/ready-attempt" ]; then touch "$QA_WORK/ready-attempt"; exit 2; fi ;;
    *dismiss.yaml) if [ ! -f "$QA_WORK/dismiss-attempt" ]; then touch "$QA_WORK/dismiss-attempt"; exit 2; fi ;;
  esac`);
  const result = stage('first-screen');
  assert.match(result.stdout, /dismiss flow failed/);
  assert.equal(result.status, 1, result.stderr);
});

for (const app of ['probe', 'probe-vanilla']) {
  test(app + ' preparation fails when module generation fails', t => {
    const { stage, stub } = fixture(t, app);
    stub('npm', 'exit 0');
    stub('node', `case "$1" in
      */gen-modules.mts) echo 'fixture module generation failed'; exit 2 ;;
      */serve.mts) exit 0 ;;
    esac
    exec "${process.execPath}" "$@"`);
    const result = stage('prepare');
    assert.match(result.stdout, /fixture module generation failed/);
    assert.equal(result.status, 1, result.stderr);
  });
}

test('a restart on the launcher fails before the crawler starts', t => {
  const { stage, stub, dir } = fixture(t, 'fieldnotes');
  stub('adb', 'case "$*" in *activities*) echo "mResumedActivity: Launcher" ;; esac');
  stub('maestro', 'case "$*" in *hierarchy*) echo "unexpected hierarchy" >> "$QA_WORK/calls"; echo "{}" ;; esac');
  const result = stage('flows');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Expo Go is not on screen before the crawl/);
  assert.match(readFileSync(join(dir, 'before-crawl-resumed.txt'), 'utf8'), /Launcher/);
  assert.match(result.stdout, /dumpsys activity exit-info/);
  assert.throws(() => readFileSync(join(dir, 'crawl.json')), { code: 'ENOENT' });
});

test('a failed Expo launch records adb arguments, both streams and exit status', t => {
  const { stage, stub } = fixture(t);
  stub('adb', 'case "$*" in *"am start"*) echo "intent refused"; echo "offline" >&2; exit 7 ;; esac');
  const result = stage('open');
  assert.equal(result.status, 1);
  const log = result.stdout + result.stderr;
  assert.match(log, /adb -s fixture shell am start .*exp:..localhost.*exit 7/s);
  assert.match(log, /intent refused/);
  assert.match(log, /offline/);
});

test('a terminated opening flow has already announced the active app and step', t => {
  const { stage, stub } = fixture(t);
  stub('maestro', 'kill -TERM "$PPID"');
  const result = stage('open');
  assert.match(result.stdout, /android sample .*open.*starting/);
  assert.match(result.stdout, /android sample .*dismiss.yaml.*starting/);
});
