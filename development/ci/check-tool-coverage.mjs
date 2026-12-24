import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkToolCoverage } from '@jini-ai/devops/checks/coverage';
import { isE2E, planSuite } from './suite-plan.mjs';
export const scopes = ['lobby', 'workspace', 'opted-in entries', 'browser add-on', 'hosted workspace'];
const exact = ids => Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.length && id === id.trim()) && new Set(ids).size === ids.length;
export function checkCoverage({ catalog, evidence, allowlist, base }) {
  assert.deepEqual(Object.keys(catalog).sort(), [...scopes].sort(), 'Missing or unexpected fixture catalog scope');
  assert(Array.isArray(evidence) && evidence.every(({ scope }) => scopes.includes(scope)), 'Missing or invalid passing tool evidence');
  assert([allowlist, base].every(value => value && typeof value === 'object' && !Array.isArray(value)), 'Missing current or base allowlist');
  const union = new Map(), perScope = {}, tested = new Set();
  for (const [index, scope] of scopes.entries()) {
    const { registry, mcp, pluginLoaders, unavailable } = catalog[scope];
    assert(exact(registry) && registry.length && exact(mcp) && (index >= 3 || mcp.length)
      && exact(pluginLoaders) && Array.isArray(unavailable), 'Incomplete fixture catalog: ' + scope);
    const executable = new Set([...registry, ...mcp, ...pluginLoaders]);
    assert(exact(unavailable.map(row => row.id)) && unavailable.every(({ id, reason }) =>
      !executable.has(id) && typeof reason === 'string' && reason.trim()), 'Invalid unavailable tools: ' + scope);
    for (const { id } of unavailable) if (!union.has(id)) union.set(id, false);
    for (const id of executable) union.set(id, true);
    const proved = new Set(evidence.filter(row => row.scope === scope).map(row => row.id));
    assert([...proved].every(id => executable.has(id)), 'Proof for an unavailable or unknown tool: ' + scope);
    for (const id of proved) tested.add(id);
    perScope[scope] = { proven: proved.size, total: executable.size, unavailable };
  }
  const result = checkToolCoverage({ catalog: [...union].map(([name, available]) => ({ name, available })), tested, allowlist, base, capabilities: [] });
  return { ...result, perScope, total: [...union.values()].filter(Boolean).length };
}
// "Rerun failed jobs" keeps every attempt's artifact. Read each shard's newest one; a shard that was
// not rerun still has only its first.
export function shardFolders(names, count) {
  return Array.from({ length: count }, (_, shard) => {
    const attempts = names.flatMap(name => {
      const [, index, attempt] = /^fixture-tools-(\d+)-(\d+)$/.exec(name) ?? [];
      return Number(index) === shard ? [Number(attempt)] : [];
    });
    assert(attempts.length, 'Missing fixture evidence in shard ' + shard);
    return `fixture-tools-${shard}-${Math.max(...attempts)}`;
  });
}
// An unbootstrapped repository has zero exemptions. A lost file or unreadable base is a gate failure.
export function coverageAllowances({ git, readText, baseSha }) {
  const path = 'development/ci/allowlist.json';
  const pin = 'development/ci/bootstrap-allowlist.ref';
  assert(/^[a-f0-9]{40}$/.test(baseSha), 'Expected a full CI base SHA');
  const baseline = git('ls-tree', '--name-only', baseSha, '--', path, pin).split('\n');
  function readOptional(file) {
    try { return readText(file); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    }
  }
  const current = readOptional(path);
  const bootstrap = readOptional(pin);
  if (baseline.includes(pin)) assert(bootstrap !== undefined, 'Missing bootstrap allowlist reference');
  if (current === undefined) {
    assert(!baseline.includes(path) && bootstrap === undefined, 'Missing current allowlist');
    assert.equal(git('rev-parse', '--is-shallow-repository'), 'false', 'Full Git history required to verify zero exemptions');
    assert.equal(git('log', '--full-history', '-1', '--format=%H', 'HEAD', baseSha, '--', path, pin), '',
      'A previous allowance file disappeared');
    return { allowlist: {}, base: {} };
  }
  const revision = baseline.includes(path) ? baseSha : bootstrap?.trim();
  assert(/^[a-f0-9]{40}$/.test(revision ?? ''), 'Pin the commit containing the reviewed bootstrap allowlist');
  return { allowlist: JSON.parse(current), base: JSON.parse(git('show', revision + ':' + path)) };
}

if (import.meta.main) {
  const [root, count = '1'] = process.argv.slice(2);
  assert(root && Number.isInteger(+count) && +count > 0, 'Pass the fixture artifact directory and shard count');
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const folders = shardFolders(readdirSync(root), Number(count));
  const folder = index => join(root, folders[index]);
  const shards = planSuite(Number(count));
  const catalogShard = shards.findIndex(({ files }) => files.includes('apps/shell/e2e/ai-tool-coverage.test.mjs'));
  const catalog = read(join(folder(catalogShard), 'tool-catalog.json'));
  const evidence = shards.flatMap(({ files }, i) => {
    const receipt = read(join(folder(i), 'covered-tools.json'));
    assert.deepEqual(receipt.files, files.filter(isE2E), 'Missing fixture evidence in shard ' + i);
    assert(Array.isArray(receipt.tools), 'Invalid tool evidence in shard ' + i); return receipt.tools;
  });
  const missing = new Set(Object.values(catalog).flatMap(scope => scope.unavailable.filter(row => row.missingReviewedPayload).map(row => row.id)));
  assert(!missing.size, 'Missing digest-verified bundled payloads: ' + [...missing].sort().join(', '));
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const baseSha = process.env.BASE_SHA || git('merge-base', 'HEAD', 'origin/main');
  const allowances = coverageAllowances({ git, readText: path => readFileSync(path, 'utf8'), baseSha });
  const result = checkCoverage({ catalog, evidence, ...allowances });
  for (const [scope, { proven, total, unavailable }] of Object.entries(result.perScope)) console.log(`${scope}: ${proven}/${total}` +
    unavailable.map(({ id, reason }) => `\n  Unavailable ${id}: ${reason}`).join(''));
  console.log(`Union: ${result.covered.length}/${result.total}`); result.failures.forEach(failure => console.error(failure));
  process.exitCode = Number(result.failures.length > 0);
}
