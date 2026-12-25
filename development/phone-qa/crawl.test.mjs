// The crawler must not call a run that tapped nothing a success, and must stop at its time limit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const crawler = fileURLToPath(new URL('./crawl.mjs', import.meta.url));

/** Runs the crawler against a stand-in `maestro` that always reports the same screen. */
function crawl(t, nodes, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-crawl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tree = { attributes: { bounds: '[0,0][1000,2000]' }, children: nodes.map(({ children, ...attributes }) => ({ attributes, children })) };
  writeFileSync(join(dir, 'maestro'), `#!/bin/sh\ncat <<'TREE'\n${JSON.stringify(tree)}\nTREE\n`);
  chmodSync(join(dir, 'maestro'), 0o755);
  const run = spawnSync(process.execPath, [crawler, '--device', 'fake', '--platform', 'android', '--app-id', 'app', '--shots', dir, '--json', join(dir, 'crawl.json'), ...extra],
    { encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env.PATH } });
  return { status: run.status, stdout: run.stdout, report: JSON.parse(readFileSync(join(dir, 'crawl.json'), 'utf8')) };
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
  const { report, stdout } = crawl(t, [title, button], ['--minutes=-1']);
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
