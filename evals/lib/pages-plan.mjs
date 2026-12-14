import assert from 'node:assert/strict';

// Keep this module independent of providers, browser and shell startup for CI discovery.
export const releaseScenario = 'ship-web-pages';
export const releaseChecks = ['trace', 'files-unchanged', 'pages-scoped-release', 'pages-approved-production', 'pages-public-action'];

export function assertPagesPlan(scenario, cases) {
  if (scenario !== releaseScenario) {
    assert.ok(!cases.some(item => item.seed === 'release' || item.checks.some(name => name.startsWith('pages-'))),
      'The release seed and checks belong only to ship-web-pages');
    return;
  }
  assert.equal(cases.length, 1, 'Expected one disposable Pages project');
  const [item] = cases;
  assert.equal(item.id, 'cloudflare-public-release');
  assert.equal(item.seed, 'release', 'Missing release seed');
  assert.deepEqual(item.checks, releaseChecks, 'Expected exactly the implemented Pages checks in order');
  assert.equal(item.turns.length, 1, 'Review a single release turn');
}
