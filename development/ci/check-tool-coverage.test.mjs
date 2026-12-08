import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCoverage, scopes } from './check-tool-coverage.mjs';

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
