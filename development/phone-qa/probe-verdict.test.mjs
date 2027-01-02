// The samples follow the commands.json format in Maestro 2.13.0's source (TestOutputWriter, CommandDebugMetadata).
// They are written by hand: no run had saved a real commands.json yet. Runs now keep each one in <app>/commands/.
import assert from 'node:assert/strict';
import test from 'node:test';
import { batchVerdicts, describeProbe, probeAccepted, probePassed } from './probe-verdict.mjs';

const LABEL = 'VERDICT ${maestro.copiedText}';
const step = (command, evaluatedCommand, sequenceNumber, status = 'COMPLETED') =>
  ({ command, metadata: { status, timestamp: 1766300000000, duration: 40, sequenceNumber, evaluatedCommand } });
const wait = { assertConditionCommand: { condition: { visible: { textRegex: '(OK|FAILED): .*' } }, timeout: '15000', optional: true } };
const read = (label) => ({ assertConditionCommand: { condition: { scriptCondition: 'true' }, label } });
const commandsJson = (label, id = 'camera') => JSON.stringify([
  step(wait, wait, 3),
  step(read(LABEL), read('VERDICT ' + id + ' ' + label), 6),
  step(read('DONE ' + id), read('DONE ' + id), 7),
]);
const row = (json, { id = 'camera', platform = 'ios' } = {}) => batchVerdicts(json, [id], { platform, maestro: 0 })[0];

test('a probe screen passes only when it said OK and its flow finished', () => {
  const ok = row(commandsJson('OK: permission granted'));
  assert.deepEqual([ok.outcome, probePassed(ok), describeProbe(ok)], ['ok', true, 'OK: permission granted']);
  assert.equal(probePassed({ ...ok, maestro: 1 }), false);

  const failed = row(commandsJson("FAILED: Cannot find native module 'ExpoCamera'"));
  assert.deepEqual([failed.outcome, probePassed(failed), describeProbe(failed)], ['failed', false, "FAILED: Cannot find native module 'ExpoCamera'"]);
});

test('no verdict read is its own outcome and never passes', () => {
  // The cleared clipboard, the label Maestro left unfilled (what its terminal output shows), a system dialog's button,
  // a flow that stopped before the read, and a run that saved nothing.
  for (const json of [commandsJson('none'), commandsJson('${maestro.copiedText}'), commandsJson('OK'), JSON.stringify([step(wait, wait, 3)]), '']) {
    const none = row(json);
    assert.equal(none.outcome, 'none');
    assert.equal(probePassed(none), false);
    assert.match(describeProbe(none), /^no verdict read: /);
  }
});

test('only the missing Android Expo Go mesh gradient adapter is a known limit', () => {
  const failure = (label, id = 'mesh-gradient') => commandsJson(label, id);
  const message = 'FAILED: ViewManagerAdapter_ExpoMeshGradient was not found in the UIManager';
  const missing = failure(message);
  const android = { platform: 'android', id: 'mesh-gradient' };
  const knownLimit = row(missing, android);
  assert.equal(knownLimit.outcome, 'known-limit');
  const withAppIdentifier = failure('FAILED: ViewManagerAdapter_ExpoMeshGradient_fixture was not found in the UIManager');
  assert.equal(row(withAppIdentifier, android).outcome, 'known-limit');
  assert.equal(probePassed(knownLimit), false);
  assert.equal(probeAccepted(knownLimit), true);
  assert.equal(probeAccepted({ ...knownLimit, maestro: 1 }), false);
  assert.equal(row(missing, { ...android, platform: 'ios' }).outcome, 'failed');
  assert.equal(row(failure(message, 'all-modules'), { ...android, id: 'all-modules' }).outcome, 'failed');
  assert.equal(row(failure('FAILED: invalid mesh colors'), android).outcome, 'failed');
  assert.equal(row('', android).outcome, 'none');
});

const marked = (label, timestamp = 0, status = 'COMPLETED') => ({ command: read('x'), metadata: { status, timestamp, evaluatedCommand: read(label) } });

test('one flow over several screens gives each its own row, and stops at the screen that stopped it', () => {
  const json = JSON.stringify([
    marked('VERDICT camera OK: fine', 1000), marked('DONE camera', 5000),
    marked('RETAP blur-open', 6000), marked('VERDICT blur none', 7000), marked('DONE blur', 12000),
    marked('VERDICT svg OK: drawn', 13000), marked('DONE svg', 14000, 'FAILED'),
    marked('VERDICT image ${maestro.copiedText}', 15000, 'PENDING'),
  ]);
  const rows = batchVerdicts(json, ['camera', 'blur', 'svg', 'image'], { platform: 'ios', maestro: 1 });
  assert.deepEqual(rows.map(({ id, maestro, outcome, seconds }) => [id, maestro, outcome, seconds]),
    [['camera', 0, 'ok', 4], ['blur', 0, 'none', 7], ['svg', 1, 'ok', undefined]]);
  assert.deepEqual(rows[1].retaps, ['open']);
  assert.deepEqual(rows.map(probePassed), [true, false, false]);
});

test('a screen whose markers are missing never passes, even if Maestro exited 0', () => {
  const rows = batchVerdicts(JSON.stringify([]), ['camera', 'blur'], { platform: 'ios', maestro: 0 });
  assert.deepEqual(rows.map((entry) => [entry.id, probePassed(entry)]), [['camera', false]]);
  assert.deepEqual(batchVerdicts('', ['camera', 'blur'], { maestro: 1 }), []);
  assert.equal(batchVerdicts('', ['camera'], { maestro: 1 })[0].text, 'Maestro saved no readable commands.json');
});

test('the module verdict names every failure without copying error details', async () => {
  const { moduleResult } = await import('./apps/capability-probe/mobile/src/probe/module-result.ts');
  const result = moduleResult(3, ['first: detail', '@group/second: detail']);
  const report = row(commandsJson(result.accessibilityLabel));
  assert.equal(describeProbe(report), 'FAILED: 2 of 3 modules threw on load (first, @group/second)');
  assert.equal(probePassed(report), false);
  assert.equal(result.detail, '2 of 3 modules threw on load');
  assert.equal(moduleResult(3, []).detail, 'all 3 modules loaded');
});

test('a failed list scroll names the row that stopped the flow', () => {
  const scroll = { scrollUntilVisible: { selector: { idRegex: 'open-webview' }, timeout: 20000 } };
  const json = JSON.stringify([step(scroll, scroll, 1, 'FAILED')]);
  const [result] = batchVerdicts(json, ['webview'], { platform: 'ios', maestro: 1 });
  assert.equal(describeProbe(result), 'no verdict read: scrolling to open-webview failed (maestro exit 1)');
  assert.equal(probeAccepted(result), false);
});
