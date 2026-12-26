import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const device = fileURLToPath(new URL('./device.sh', import.meta.url));

function stage(t, name, { fail = '', app = 'stillwave', serial = 'fixture' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-device-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'android', app, 'shots'), { recursive: true });
  writeFileSync(join(dir, 'state-android-' + app + '.env'), "began=0\nurl=exp://localhost:8090\nserve_pid=''\n");
  for (const [bin, script] of Object.entries({
    sleep: ':',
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
  return spawnSync('bash', [device, 'android', '--stage', name, app], {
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
