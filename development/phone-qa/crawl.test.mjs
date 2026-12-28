// The crawler must not call a run that tapped nothing a success, and must stop at its time limit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const crawler = fileURLToPath(new URL('./crawl.mjs', import.meta.url));

/** Runs the crawler against a stand-in `maestro` with an optional change after the tap. */
function crawl(t, nodes, extra = [], { dead = false, tapFailure = false, scrollFailure = false, losesShortTaps = false, setup = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-crawl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tree = { attributes: { bounds: '[0,0][1000,2000]' }, children: nodes.map(({ children, ...attributes }) => ({ attributes, children })) };
  const after = { ...tree, children: [...tree.children, { attributes: { ...title, text: 'Task added' } }] };
  writeFileSync(join(dir, 'maestro'), `#!/bin/sh
${setup}
case "$3" in
  test)
    case "$*" in
      *'.scroll.yaml'*) exit ${Number(scrollFailure)} ;;
      *) ${losesShortTaps ? 'for last; do :; done; grep -q longPressOn "$last" && touch .tapped' : dead ? ':' : 'touch .tapped'}; exit ${Number(tapFailure)} ;;
    esac ;;
esac
if test -e .tapped; then
  cat <<'AFTER'
${JSON.stringify(after)}
AFTER
else
  cat <<'TREE'
${JSON.stringify(tree)}
TREE
fi
`);
  chmodSync(join(dir, 'maestro'), 0o755);
  const run = spawnSync(process.execPath, [crawler, '--device', 'fake', '--platform', 'android', '--app-id', 'app', '--shots', dir, '--json', join(dir, 'crawl.json'), ...extra],
    { encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env.PATH } });
  return { status: run.status, stdout: run.stdout, report: JSON.parse(extra.includes('--check-screen') ? run.stdout : readFileSync(join(dir, 'crawl.json'), 'utf8')) };
}
const title = { text: 'Fieldnotes', bounds: '[0,200][500,300]', clickable: 'false' };
const button = { text: 'Add task', bounds: '[0,400][500,500]', clickable: 'true' };

test('a screen with nothing to tap fails and prints what was on it', (t) => {
  const { status, stdout } = crawl(t, [title]);
  assert.equal(status, 1);
  assert.match(stdout, /Found no control to tap/);
  assert.match(stdout, /on screen: \["Fieldnotes"\]/);
});

test('a screen with a button is tapped and passes', (t) => {
  const { status, report } = crawl(t, [title, button]);
  assert.equal(status, 0);
  assert.deepEqual(report.taps.map((tap) => tap.label), ['Add task']);
});

test('the time limit stops the crawl and names what is left', (t) => {
  const { report, stdout, status } = crawl(t, [title, button], ['--minutes=-1']);
  assert.equal(status, 1);
  assert.deepEqual(report.untried, ['Add task']);
  assert.match(stdout, /1 of 1 controls not tried/);
});

test('an Android clickable parent uses its non-clickable child label', (t) => {
  const { status, report } = crawl(t, [title, {
    ...button,
    text: '',
    children: [{ attributes: { text: 'Add task', bounds: '[20,420][250,460]', clickable: 'false' } }],
  }]);
  assert.equal(status, 0);
  assert.deepEqual(report.taps.map(({ label, point }) => ({ label, point })), [
    { label: 'Add task', point: [250, 450] },
  ]);
});

test('a dead control fails the crawl', t => {
  const { status, report } = crawl(t, [title, button], [], { dead: true });
  assert.equal(report.taps[0]?.changed, false);
  assert.equal(status, 1);
});

test('a failed tap fails even if the view changed', t => {
  const { status, report } = crawl(t, [title, button], [], { tapFailure: true });
  assert.equal(report.taps[0]?.tapped, false);
  assert.equal(status, 1);
});

test('a failed scroll fails after a successful tap', t => {
  const { status, report } = crawl(t, [title, button], [], { scrollFailure: true });
  assert.equal(report.scroll.ok, false);
  assert.equal(status, 1);
});

test('a configured flow only checks named controls and ignores intentionally idle labels', t => {
  const idle = { ...button, text: 'Current filter' };
  const { status, report } = crawl(t, [title, idle, button], ['--control', 'Add task']);
  assert.equal(status, 0);
  assert.deepEqual(report.taps.map(row => row.label), ['Add task']);
});

test('iOS static text is never treated as a dead control', t => {
  const control = { accessibilityText: 'Quiet mode', bounds: '[0,400][500,500]' };
  const { status, report } = crawl(t, [title, control], ['--platform', 'ios', '--control', 'Quiet mode']);
  assert.equal(status, 0);
  assert.deepEqual(report.taps.map(row => row.label), ['Quiet mode']);
});

test('an iPhone switch row is tapped on the switch, not in its blank middle', t => {
  const row = { accessibilityText: 'Quiet mode', bounds: '[0,400][500,500]' };
  const { report } = crawl(t, [title, row], ['--platform', 'ios', '--control', 'Quiet mode', '--switch', 'Quiet mode']);
  assert.deepEqual(report.taps.map(tap => tap.point), [[450, 450]]);
});

test('the first-screen check requires readable app content without an error', t => {
  const extra = ['--check-screen'];
  const heading = { ...title, text: 'Settings' };
  assert.deepEqual(crawl(t, [heading], extra).report, { texts: ['Settings'] });
  for (const nodes of [[], [{ ...heading, text: 'Render Error' }]]) {
    const { status, report } = crawl(t, nodes, extra);
    assert.equal(status, 1);
    assert.ok(report.error);
  }
});

test('failed tap and scroll commands each fail the crawl and retain the report', t => {
  for (const [file, failed] of [['*.crawl-01-*.yaml', report => !report.taps[0].tapped], ['*.scroll.yaml', report => !report.scroll.ok]]) {
    const { status, report } = crawl(t, [title, button], [], { setup: `case "$*" in ${file}) exit 1 ;; esac` });
    assert.equal(status, 1);
    assert.equal(failed(report), true);
  }
});

test('an enabled switch that does not change its checked state fails the crawl', t => {
  const { status, stdout, report } = crawl(t, [title, {
    ...button, text: 'Quiet mode', class: 'android.widget.Switch', enabled: true, checked: false,
  }], [], { dead: true });
  assert.equal(status, 1);
  assert.equal(report.taps[0].unchangedToggle, true);
  assert.match(stdout, /checked state of "Quiet mode" did not change/);
});

test('on an iPhone a lost tap is pressed again, held, and reported; a dead control still fails', t => {
  const control = { accessibilityText: 'Quiet mode', bounds: '[0,400][500,500]' };
  const extra = ['--platform', 'ios', '--control', 'Quiet mode'];
  const lost = crawl(t, [title, control], extra, { losesShortTaps: true });
  assert.equal(lost.status, 0);
  assert.deepEqual(lost.report.taps.map(tap => [tap.changed, tap.retapped]), [[true, true]]);
  assert.match(lost.stdout, /did nothing, so it was pressed again, held/);
  const dead = crawl(t, [title, control], extra, { dead: true });
  assert.equal(dead.status, 1);
  assert.equal(dead.report.taps[0].changed, false);
});
