import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanHooks } from './check-hooks.mjs';

const script = fileURLToPath(new URL('./check-hooks.mjs', import.meta.url));
const bad = 'function Panel({ flag }) { if (flag) useState(0); return null; }';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'hooks-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  copyFileSync('.oxlintrc.json', join(cwd, '.oxlintrc.json'));
  mkdirSync(join(cwd, 'development'));
  const source = join(cwd, 'panel.jsx');
  writeFileSync(source, bad);
  const baseline = scanHooks(cwd);
  assert.equal(baseline.length, 1);
  writeFileSync(join(cwd, 'development/hooks-baseline.json'), JSON.stringify(baseline));
  return code => {
    writeFileSync(source, code);
    const run = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  };
}

test('known hook findings pass unchanged and after unrelated line shifts', t => {
  const run = fixture(t);
  for (const code of [bad, '\n\n' + bad]) {
    const result = run(code);
    assert.equal(result.status, 0, result.output);
    assert.doesNotMatch(result.output, /shrink/i);
  }
});

test('another occurrence fails and names the new hook finding', t => {
  const result = fixture(t)(bad + '\n' + bad.replace('Panel', 'Other'));
  assert.equal(result.status, 1);
  assert.match(result.output, /panel.jsx:2.*rules-of-hooks.*useState/);
});

test('a fix passes and asks for a smaller baseline', t => {
  const result = fixture(t)('function Panel() { return null; }');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /shrink.*hooks-baseline.json/i);
});
