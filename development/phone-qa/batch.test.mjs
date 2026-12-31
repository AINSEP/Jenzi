// The probe screens share Maestro processes: every process restarts its on-device runner, which takes minutes on a CI
// iPhone, so one per screen and one per Back press could not finish inside the step limits.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./device.sh', import.meta.url));
const screens = ['camera', 'blur', 'svg', 'image', 'audio', 'haptics', 'storage', 'device'];

/** A stand-in maestro. It runs the markers of a probe flow; the screen named `crash` stops its flow. */
const maestro = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2), file = args.at(-1), root = process.env.QA_FIXTURE;
fs.appendFileSync(path.join(root, 'calls'), path.basename(file) + '\\n');
if (path.basename(file) !== '.probe-batch.yaml') process.exit(0);
const flow = fs.readFileSync(file, 'utf8');
fs.writeFileSync(path.join(root, 'flow-' + fs.readdirSync(root).filter(n => n.startsWith('flow-')).length + '.yaml'), flow);
const steps = [];
let code = 0;
for (const [, label] of flow.matchAll(/label: "((?:VERDICT|DONE) [^"]*)"/g)) {
  const [kind, id] = label.split(' ');
  if (id === process.env.QA_CRASH) { code = 1; break; }
  if (process.env.QA_NO_RECORD && flow.match(/DONE /g).length > 1) process.exit(1);
  const filled = label.replace('\${maestro.copiedText}', 'OK: ' + id);
  steps.push({ metadata: { status: 'COMPLETED', timestamp: steps.length * 1000, evaluatedCommand: { assertConditionCommand: { label: filled } } } });
}
const debug = args[args.indexOf('--debug-output') + 1];
if (code) {
  fs.mkdirSync(path.join(debug, 'screen-hierarchy'));
  fs.writeFileSync(path.join(debug, 'screen-hierarchy', 'step-003-scrollUntilVisible-open-blur.json'), '{"text":"at timeout"}');
}
fs.writeFileSync(path.join(debug, 'commands.json'), JSON.stringify(steps));
process.exit(code);
`;

function probe(t, env = {}, stages = [screens]) {
  const root = mkdtempSync(join(tmpdir(), 'phone-qa-batch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'out', 'android', 'probe');
  mkdirSync(join(dir, 'shots'), { recursive: true });
  mkdirSync(join(root, 'work'));
  writeFileSync(join(root, 'work', 'state-android-probe.env'), "began=0\nurl=exp://localhost\nserve_pid=''\n");
  for (const [name, body] of Object.entries({ sleep: '#!/bin/sh\n', adb: '#!/bin/sh\n', maestro })) {
    writeFileSync(join(root, name), body, { mode: 0o755 });
  }
  const runs = stages.map(ids => spawnSync('bash', [script, 'android', '--stage', 'screens', 'probe', ...ids], {
    encoding: 'utf8', timeout: 60_000, env: { ...process.env, ...env, PATH: root + delimiter + process.env.PATH,
      QA_MAESTRO_BIN_DIR: root, QA_FIXTURE: root, QA_OUT: join(root, 'out'), QA_WORK: join(root, 'work'),
      QA_CACHE: join(root, 'cache'), QA_DATA: join(root, 'data'), DEVICE: 'fixture' },
  }));
  const calls = existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8').trim().split('\n') : [];
  const rows = readFileSync(join(dir, 'probe.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const flows = readdirSync(root).filter((name) => name.startsWith('flow-')).sort().map((name) => readFileSync(join(root, name), 'utf8'));
  return { run: runs.at(-1), runs, dir, rows, flows, batches: calls.filter((name) => name === '.probe-batch.yaml').length, calls };
}

test('eight screens run in two Maestro processes, Back presses included', (t) => {
  const { run, rows, calls, flows } = probe(t);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(calls, ['.probe-batch.yaml', '.probe-batch.yaml']);
  assert.deepEqual(rows.map((row) => [row.id, row.passed]), screens.map((id) => [id, true]));
  // Each screen clears the copied text before reading, so one screen's OK cannot pass the next.
  assert.equal(flows[0].match(/- setClipboard: "none"\n- copyTextFrom/g).length, 6);
  assert.equal(flows[0].match(/centerElement: true/g).length, 6);
});

test('a screen that stops its flow fails alone; the app is reopened and the screens after it still run', (t) => {
  const { run, rows, calls } = probe(t, { QA_CRASH: 'blur' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.deepEqual(rows.map((row) => [row.id, row.passed]), screens.map((id) => [id, id !== 'blur']));
  assert.ok(calls.includes('.ready.yaml'), 'waits for the probe list after reopening');
});

test('a flow that leaves no record is run again one screen at a time', (t) => {
  const { run, rows, batches } = probe(t, { QA_NO_RECORD: '1' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(rows.length, screens.length);
  assert.equal(batches, 1 + screens.length);
});

test('separate probe stages retain the failed commands as well as later successes', t => {
  const { runs, dir } = probe(t, { QA_CRASH: 'glass' }, [['glass'], ['swiftui-glass'], ['camera']]);
  assert.deepEqual(runs.map(run => run.status), [1, 0, 0]);
  const entries = readdirSync(join(dir, 'commands'));
  assert.deepEqual(entries.sort(), ['flow-1.json', 'flow-2.json', 'flow-3.json', 'glass']);
  const files = entries.filter(name => name.endsWith('.json'));
  assert.equal(files.length, 3);
  assert.ok(files.some(file => readFileSync(join(dir, 'commands', file), 'utf8') === '[]'));
});

test('a later batch cannot erase the hierarchy from the failed scroll', t => {
  const { dir, run } = probe(t, { QA_CRASH: 'blur' });
  const file = 'step-003-scrollUntilVisible-open-blur.json';
  assert.match(run.stdout, /step-003-scrollUntilVisible-open-blur.json/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'commands', 'camera', file))).text, 'at timeout');
});

test('the published module verdict includes even the last loader message', t => {
  const root = mkdtempSync(join(tmpdir(), 'phone-qa-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'ios', 'probe');
  mkdirSync(dir, { recursive: true });
  const summary = "FAILED: 2 of 114 modules threw on load. " + 'details '.repeat(22) + "expo-widgets: Cannot find native module 'ExpoWidgets'";
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ probe: [{ id: 'all-modules', summary }], flows: [] }));
  const run = spawnSync(process.execPath, [join(script, '..', 'report.mjs'), '--root', root]);
  assert.equal(run.status, 0, run.stderr.toString());
  assert.ok(readFileSync(join(root, 'README.md'), 'utf8').includes(summary));
});

test('the report distinguishes unavailable native modules from unrun probes', t => {
  const root = mkdtempSync(join(tmpdir(), 'phone-qa-limits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'android', 'probe');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pruned.txt'), '[phone-qa] Expo Go unavailable: expo-widgets (ExpoWidgets)\n');
  const run = spawnSync(process.execPath, [join(script, '..', 'report.mjs'), '--root', root]);
  assert.equal(run.status, 0, run.stderr.toString());
  const report = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(report.includes('expo-widgets (ExpoWidgets)'));
  assert.ok(report.includes('ExpoMeshGradient'));
});

test('repeated failed stages retain both command records and both scroll hierarchies', t => {
  const { runs, dir } = probe(t, { QA_CRASH: 'blur' }, [['blur'], ['blur']]);
  assert.deepEqual(runs.map(run => run.status), [1, 1]);
  for (const [index, folder] of ['blur', 'blur-2'].entries()) {
    assert.equal(readFileSync(join(dir, 'commands', 'flow-' + (index + 1) + '.json'), 'utf8'), '[]');
    const file = join(dir, 'commands', folder, 'step-003-scrollUntilVisible-open-blur.json');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).text, 'at timeout');
  }
});
