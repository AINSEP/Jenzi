import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isE2E, laneFile, lanes, planSuite } from './suite-plan.mjs';

// Either a shard (`<index> <count>`) or a named lane of suite-plan.mjs (`linux-extra`, `macos`).
const [which = '0', count = '1'] = process.argv.slice(2);
const lane = Object.hasOwn(lanes, which) ? lanes[which] : undefined;
const index = lane ? which : Number(which);
const shard = lane ? { files: Object.keys(lane).map(laneFile), seconds: 0 } : planSuite(Number(count))[index];
assert(shard && shard.files.length, 'No such deterministic test shard or lane');
const workspace = resolve(process.env.JENZI_CI_WORKSPACE ?? '..');
const root = join(workspace, '.ci');
const artifacts = join(root, `fixture-tools-${index}`);
const repoScratch = resolve('ADS-memory/.local-artifacts/ci-runner');
const home = process.env.JENZI_CI_HOME ?? join(root, `home-${index}`);
rmSync(artifacts, { force: true, recursive: true });
mkdirSync(artifacts, { recursive: true });
const local = new Map(Object.entries({ 'agent-plugins': 5460, 'agy-approval': 5421, 'ai-tool-coverage': 5421,
  'dock-parity': 5421, 'iframe-isolation': 5460, observability: 5460, 'preview-phone-panel': 5421,
  'preview-repair': 5460, 'preview-storage': 5421, 'startup-timing': 5421 }));
const ports = new Map([...local, ['cross-page-evals', 5700], ['engineering-guidance', 5421],
  ['observability-generated', 5460], ['preview-package', 5450], ['preview-restart', 5690]]);
const skip = {
  'memory-chip': '^desktop renders Memory|^modal groups App|^Stop tears down|^Memory opens by keyboard|^desktop Memory omits',
  'observability-generated': '^linked web crash',
  'preview-status': "^agent reads the running Preview's runtime error",
  'show-the-result': 'checks the real linked Expo export',
};
const failed = [], completedFixtures = [], proven = new Map();
let tracedFiles = 0;
console.log(lane ? `Lane ${which}: ${shard.files.length} files`
  : `Shard ${index + 1}/${count}: ${shard.files.length} files, ${Math.round(shard.seconds / 60)} measured minutes of tests`);
function configureTrace(file, env) {
  // Only the isolated, scripted e2e children inherit the shard trace. Never pass provider credentials.
  if (isE2E(file) && env.JENZI_TRACE_SQLITE) {
    tracedFiles++;
    for (const key of Object.keys(env)) {
      if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete env[key];
    }
  } else if (!isE2E(file)) {
    // Non-E2E children use their own profile defaults and must not write the shard artifact.
    delete env.JENZI_TRACE_SQLITE;
    delete env.JENZI_TRACE_SCENARIO;
  }
}

function fileEnvironment(file, name) {
  const port = lane?.[name] ?? ports.get(name);
  const scratch = name === 'cross-page-evals' ? resolve('ADS-memory/.local-artifacts/cross-page-evals')
    : join(local.has(name) ? repoScratch : root, `scratch-${index}`, name);
  const temp = join(root, `tmp-${index}`, name);
  const env = { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'),
    PATH: (process.env.PATH ?? '').split(delimiter).filter(dir => dir !== '/opt/codex/bin').join(delimiter),
    CLAUDE_BIN: '', CODEX_BIN: '', AGENT_RUNTIME_HOME: home, AGENT_RUNTIME_RESOURCE_ROOT: home,
    TMPDIR: temp, TMP: temp, TEMP: temp, JENZI_TEST_SCRATCH_ROOT: scratch,
    COREPACK_HOME: process.env.COREPACK_HOME ?? join(root, 'corepack'), JENZI_CDP_PORT: 'off',
    JENZI_TOOL_EVIDENCE: join(temp, 'covered-tools.json'), JENZI_TOOL_CATALOG: join(artifacts, 'tool-catalog.json'),
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(root, 'chromium') };
  for (const key of ['JENZI_E2E_REPO_LOCAL', 'JENZI_PORT', 'JENZI_PORT_RANGE', 'JENZI_SHELL_DATA_DIR']) delete env[key];
  configureTrace(file, env);
  if (local.has(name)) env.JENZI_E2E_REPO_LOCAL = '1';
  if (name === 'memory-chip' && lane) env.JENZI_E2E_CDP_PORT = String(port + 9);
  if (port) Object.assign(env, { JENZI_PORT: String(port), JENZI_PORT_RANGE: `${port}-${Math.floor(port / 10) * 10 + 9}` });
  for (const dir of [home, env.TMPDIR, scratch]) mkdirSync(dir, { recursive: true });
  return env;
}

const nameOf = file => basename(file).replace(/\.(test|spec)\.(mjs|ts)$/, '');
const isVitest = file => file.endsWith('.ts') && !/from ['"]node:test['"]/.test(readFileSync(file, 'utf8'));
const vitestCommand = ['corepack', 'pnpm', 'exec', 'vitest', 'run', '--maxWorkers=1', '--minWorkers=1'];

function testCommand(file, name) {
  return isVitest(file)
    ? [...vitestCommand, file]
    : [process.execPath, '--experimental-test-module-mocks', '--test', '--test-concurrency=1',
      ...(skip[name] && !lane ? [`--test-skip-pattern=${skip[name]}`] : []),
      ...(isE2E(file) ? ['--test-reporter=spec', '--test-reporter-destination=stdout',
        `--test-reporter=${fileURLToPath(new URL('./tool-evidence.mjs', import.meta.url))}`, '--test-reporter-destination=stdout'] : []), file];
}

function runFile(file) {
  const name = nameOf(file);
  const env = fileEnvironment(file, name);
  rmSync(env.JENZI_TOOL_EVIDENCE, { force: true });
  const args = testCommand(file, name);
  console.log(`\n▶ ${file}`);
  // A lane file may build several real phone bundles; on a CI Mac one such test alone takes four minutes.
  const timeout = file.endsWith('.ts') ? '70s' : lane ? '900s' : '480s';
  // macOS has no `timeout`; its job installs coreutils, which names it gtimeout.
  const limiter = process.platform === 'darwin' ? 'gtimeout' : 'timeout';
  const result = spawnSync(limiter, ['--kill-after=10s', timeout, ...args], { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) console.error(`File exited with status ${result.status ?? result.signal}: ${file}`);
  if (isE2E(file) && existsSync(env.JENZI_TOOL_EVIDENCE)) {
    const rows = JSON.parse(readFileSync(env.JENZI_TOOL_EVIDENCE, 'utf8'));
    for (const row of rows) proven.set(JSON.stringify([row.scope, row.id]), row);
    completedFixtures.push(file);
  }
  return result.status === 0;
}
// One vitest start for every plain unit file: starting it once per file cost minutes per run.
// Files with their own port or repo-local setup still run alone.
function runUnits(files) {
  if (!files.length) return;
  console.log(`\n▶ ${files.length} unit files in one vitest run`);
  const result = spawnSync('timeout', ['--kill-after=10s', '900s', ...vitestCommand, ...files],
    { env: fileEnvironment(files[0], 'units'), stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) failed.push(`unit files (status ${result.status ?? result.signal}; vitest names each one above)`);
}
const units = shard.files.filter(file => !ports.has(nameOf(file)) && isVitest(file));
try {
  runUnits(units);
} catch (error) {
  console.error('Could not finish collecting unit results:', error);
  failed.push('unit files');
}
for (const file of shard.files.filter(file => !units.includes(file))) {
  try {
    if (!runFile(file)) failed.push(file);
  } catch (error) {
    console.error(`Could not finish collecting results for ${file}:`, error);
    failed.push(file);
  }
}
writeFileSync(join(artifacts, 'covered-tools.json'), JSON.stringify({ files: completedFixtures, tools: [...proven.values()] }) + '\n');
if (failed.length) {
  console.error('Failed test files:\n' + failed.join('\n'));
  process.exitCode = 1;
}
if (tracedFiles) {
  const { DatabaseSync } = await import('node:sqlite');
  const { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario = 'dev', GITHUB_SHA: sha } = process.env;
  assert.ok(existsSync(path), `${tracedFiles} traced e2e files ran but no SQLite trace was written at ${path}`);
  // A failed migration can leave an empty file. Verify the shard's rows without creating a database.
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const counts = {};
    for (const table of ['runs', 'turns', 'tool_calls', 'spans', 'errors']) {
      counts[table] = db.prepare(`SELECT count(*) AS n FROM ${table} WHERE app = 'jenzi' AND scenario = ? AND (? IS NULL OR "commit" = ?)`)
        .get(scenario, sha ?? null, sha ?? null).n;
    }
    console.log(`SQLite trace ${path} (${tracedFiles} e2e files, ${scenario})`, counts);
    assert.ok(counts.runs, `No Jenzi runs recorded for ${scenario} in ${path}`);
  } finally { db.close(); }
}
