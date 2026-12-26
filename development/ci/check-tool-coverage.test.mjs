import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkCoverage, coverageAllowances, scopes, shardFolders } from './check-tool-coverage.mjs';

function fixture() {
  return {
    catalog: Object.fromEntries(scopes.map(scope => [scope, { registry: ['proven', 'debt'], mcp: ['proven'], pluginLoaders: [], unavailable: [] }])),
    evidence: [{ scope: 'lobby', id: 'proven' }],
    allowlist: { debt: 'TODO: assert a tool outcome' },
    base: { debt: 'TODO: assert a tool outcome' },
  };
}

test('a new catalog tool must be covered', () => {
  const input = fixture();
  assert.deepEqual(checkCoverage(input).failures, []);
  input.catalog.workspace.registry.push('fake.catalog.tool');
  assert.deepEqual(checkCoverage(input).failures, ['Uncovered tool: fake.catalog.tool']);
});

test('an exact-ID allowance cannot grow relative to base', () => {
  const input = fixture();
  input.catalog.workspace.registry.push('fake.catalog.tool');
  input.allowlist['fake.catalog.tool'] = 'TODO: not a reviewed exception';
  assert.deepEqual(checkCoverage(input).failures, ['Allowlist grew: fake.catalog.tool']);
});

test('a now-covered allowance is stale', () => {
  const input = fixture();
  input.evidence.push({ scope: 'workspace', id: 'debt' });
  assert.deepEqual(checkCoverage(input).failures, ['Remove stale exception: debt']);
});

test('an absent allowance is stale and empty todos are invalid', () => {
  const input = fixture();
  input.allowlist.debt = ' ';
  for (const row of Object.values(input.catalog)) row.registry.pop();
  assert.deepEqual(checkCoverage(input).failures, ['Exception needs a todo: debt', 'Remove stale exception: debt']);
});

test('missing scopes and out-of-scope evidence fail closed', () => {
  const input = fixture();
  input.catalog.lobby.registry.push('lobby.only');
  input.evidence.push({ scope: 'workspace', id: 'lobby.only' });
  assert.throws(() => checkCoverage(input), /Proof for an unavailable or unknown tool/);
  delete input.catalog['hosted workspace'];
  assert.throws(() => checkCoverage(input), /Missing or unexpected fixture catalog scope/);
});

test('a rerun shard is read from its newest attempt, and every shard needs evidence', () => {
  const names = ['fixture-tools-0-1', 'fixture-tools-1-10', 'fixture-tools-1-9', 'traces-2'];
  assert.deepEqual(shardFolders(names, 2), ['fixture-tools-0-1', 'fixture-tools-1-10']);
  assert.throws(() => shardFolders(names, 3), /Missing fixture evidence in shard 2/);
});

const path = 'development/ci/allowlist.json';
const pin = 'development/ci/bootstrap-allowlist.ref';
const baseSha = 'a'.repeat(40);
function allowances({ files = {}, tracked = [], history = '', shallow = false, fail = '' } = {}) {
  return coverageAllowances({ baseSha, readText(name) {
    if (Object.hasOwn(files, name)) return files[name];
    throw Object.assign(new Error('absent'), { code: 'ENOENT' });
  }, git(command, ...args) {
    if (fail === command) throw new Error('Git unavailable');
    if (command === 'ls-tree') { assert.equal(args[1], baseSha); return tracked.join('\n'); }
    if (command === 'rev-parse') return String(shallow);
    if (command === 'log') { assert.ok(args.includes(path) && args.includes(pin)); return history; }
    if (command === 'show') { assert.equal(args[0], baseSha + ':' + path); return '{"debt":"known"}'; }
    assert.fail('Unexpected Git operation');
  } });
}

test('never bootstrapped means every tool needs passing evidence', () => {
  const input = { ...fixture(), ...allowances() };
  assert.deepEqual(checkCoverage(input).failures, ['Uncovered tool: debt']);
  input.evidence.push({ scope: 'workspace', id: 'debt' });
  assert.deepEqual(checkCoverage(input).failures, []);
});

test('zero exemptions cannot hide removed files, shallow clones or inaccessible Git objects', () => {
  assert.throws(() => allowances({ tracked: [path] }), /Missing current/);
  assert.throws(() => allowances({ tracked: [pin] }), /Missing bootstrap/);
  assert.throws(() => allowances({ history: baseSha }), /disappeared/);
  assert.throws(() => allowances({ shallow: true }), /Full Git history/);
  assert.throws(() => allowances({ fail: 'ls-tree' }), /Git unavailable/);
  assert.throws(() => allowances({ fail: 'log' }), /Git unavailable/);
  assert.throws(() => allowances({ files: { [path]: '{}' } }), /Pin the commit/);
});

test('the existing baseline and first reviewed bootstrap still enforce shrink-only exemptions', () => {
  for (const config of [{ tracked: [path] }, { files: { [pin]: baseSha } }]) {
    const result = allowances({ ...config, files: { ...config.files, [path]: '{"other":"new"}' } });
    assert.deepEqual(result.base, { debt: 'known' });
    assert.ok(checkCoverage({ ...fixture(), ...result }).failures.includes('Allowlist grew: other'));
  }
  assert.throws(() => allowances({ tracked: [path], files: { [path]: '{' } }), SyntaxError);
});

test('shard zero still checks source when the mandatory eval harness fails after setup', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const matrix = workflow.slice(workflow.indexOf('  test:'), workflow.indexOf('  desktop-walk:'));
  const steps = matrix.split(/^      - /m);
  const harness = steps.find(step => step.includes('evals/lib/test-app.selftest.mjs'));
  const source = steps.find(step => step.includes('run: bash development/ci/check-source.sh'));
  assert.match(harness, /if: \$\{\{ !cancelled\(\) && matrix\.shard == 0 \}\}$/m);
  assert.match(source, /if: \$\{\{ !cancelled\(\) && steps\.setup\.outcome == 'success' && matrix\.shard == 0 \}\}(?: # ci-guard-exception check-skipped: .+)?$/m);
  for (const step of [harness, source]) assert.doesNotMatch(step, /continue-on-error/);
});

test('a failed shard still uploads mandatory fixture evidence and runs the strict coverage gate', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const matrix = workflow.slice(workflow.indexOf('  test:'), workflow.indexOf('  desktop-walk:'));
  assert.match(matrix, /fail-fast: false/);
  assert.match(matrix, /^        shard: \[0, 1, 2, 3, 4\]$/m);
  assert.match(matrix, /^        run: node development\/ci\/run-suite\.mjs \$\{\{ matrix\.shard \}\} 5$/m);
  const upload = matrix.split(/^      - /m).find(step => step.includes('name: fixture-tools-'));
  assert.match(upload, /if: always\(\)/);
  assert.match(upload, /name: fixture-tools-\$\{\{ matrix\.shard \}\}-\$\{\{ github\.run_attempt \}\}$/m);
  assert.match(upload, /path: \.ci\/fixture-tools-\$\{\{ matrix.shard \}\}\/\*\.json/);
  assert.match(upload, /include-hidden-files: true/);
  assert.match(upload, /if-no-files-found: error/);
  const gate = workflow.slice(workflow.indexOf('  tool-coverage:'));
  assert.match(gate, /needs: test/);
  // Runs after a failed shard (not on cancel) and, per CI waste rule 2, skips draft PRs.
  assert.match(gate, /^    if: "!cancelled\(\) && github\.event\.pull_request\.draft != true"$/m);
  assert.match(gate, /pattern: 'fixture-tools-\*', path: \.ci/);
  assert.match(gate, /^      - run: node development\/ci\/check-tool-coverage\.mjs \.ci 5$/m);
  assert.doesNotMatch(gate, /continue-on-error/);
});
