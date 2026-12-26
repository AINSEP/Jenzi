import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const selector = fileURLToPath(new URL('./probe-screens.sh', import.meta.url));
const staged = ['swiftui-glass', 'mesh-gradient', 'blur', 'compose']
  .map(id => `{ id: '${id}' },\n`).join('');

function selected(platform) {
  return execFileSync('bash', ['-c', '. "$1"; probe_screen_ids "$2" -', 'probe-test', selector, platform],
    { input: staged, encoding: 'utf8' }).trim().split('\n');
}

test('default probe checks schedule mesh gradient on iOS only', () => {
  assert.deepEqual(selected('android'), ['blur', 'compose']);
  assert.deepEqual(selected('ios'), ['swiftui-glass', 'mesh-gradient', 'blur']);
});
