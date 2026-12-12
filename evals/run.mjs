import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';

async function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: 'string', multiple: true },
    engine: { type: 'string', multiple: true },
    headless: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  } });
  assert.equal(values.scenario?.length, 1, 'Pass exactly one --scenario <file.json>');
  const [file] = values.scenario;
  assert.ok(file.endsWith('.json'), 'Scenarios must be JSON');
  const [engine] = values.engine ?? ['codex'];
  assert.ok(engine === 'codex' && (values.engine?.length ?? 1) === 1, 'Only --engine codex is supported');
  const plan = JSON.parse(await readFile(file, 'utf8'));
  const seconds = plan.budget[engine];
  assert.ok(Number.isSafeInteger(seconds) && seconds > 0, 'Expected a positive turn budget in seconds');
  assert.ok(plan.cases.length && new Set(plan.cases.map(c => c.id)).size === plan.cases.length, 'Expected unique cases');
  for (const item of plan.cases) {
    assert.ok(item.id && item.turns.length >= 1 && item.turns.length <= 3 && item.turns.every(t => t.say?.trim()));
    assert.ok(item.checks.length && item.checks.includes('trace'), 'Each case must check its trace');
  }
  const scenario = basename(file, '.json');
  const headless = values.headless ?? false;
  if (values['dry-run']) {
    console.log(`Dry run · ${scenario} · ${engine} CLI · ${headless ? 'headless' : 'headed'} · ${seconds}s per turn`);
    console.log('Check ChatGPT login and load. Prefer gpt-6.2-sol or the first concrete model.');
    console.log('Isolated Jenzi profile and ports 5820-5829. Select runtime and model in chat.');
    console.log('ADS-memory/.local-artifacts/evals/<run-id>/{trace.sqlite,result.json,report.md}');
    for (const item of plan.cases) {
      console.log(item.id, item.seed ? 'seed ' + item.seed : 'new chat', item.reasoning ? item.reasoning + ' effort' : '');
      for (const turn of item.turns) console.log(' ', turn.repair ? 'Fix it' : turn.model ?? 'preferred model', '·', turn.say);
      console.log('  Checks · ' + item.checks.join(', '));
      if (item.blocked) console.log(' ', item.blocked);
    }
    return;
  }
  assert.ok(process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS,
    'Real evals run only on the owner’s Mac, outside CI');
  assert.ok(loadavg()[0] <= 40, 'Load above 40. Refusing to start.');
  for (const key of Object.keys(process.env)) {
    if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete process.env[key];
  }
  const { run } = await import('./lib/run-suite.mjs');
  process.exit(await run({ scenario, engine, headless, seconds, cases: plan.cases }));
}

try { await main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
