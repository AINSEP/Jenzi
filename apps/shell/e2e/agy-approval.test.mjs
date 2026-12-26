import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import * as filePorts from '@jini-ai/node-adapters/fs';
import { chromium } from 'playwright';
import { sandboxShell } from './sandbox-shell.mjs';

test('an Antigravity turn is refused while a switch is off and runs Jenzi tools once every switch is on', { timeout: 120_000 }, async (t) => {
  const base = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/agy-approval/', import.meta.url));
  await mkdir(base, { recursive: true, mode: 0o700 });
  const scratch = await mkdtemp(join(base, 'run-'));
  const repoLocal = process.env.JENZI_E2E_REPO_LOCAL === '1';
  const fixtureRepo = repoLocal ? join(scratch, 'fixture-repo') : undefined;
  if (fixtureRepo) await mkdir(fixtureRepo, { mode: 0o700 });
  const profile = join(scratch, 'profile');
  const agyConfigHome = join(scratch, 'test-registry');
  const registry = join(agyConfigHome, '.gemini/config/mcp_config.json');
  const settings = join(agyConfigHome, '.gemini/antigravity-cli/settings.json');
  const launchLog = join(scratch, 'launch.jsonl');
  const fixtureBin = join(scratch, 'bin');
  const unrelated = { command: '/not-used-by-this-test', args: [] };
  const registryBefore = JSON.stringify({ untouched: 'keep', mcpServers: { jini: unrelated, other: unrelated } });
  const settingsBefore = JSON.stringify({ permissions: { allow: ['mcp(jini/*)', 'command(git)'] } });
  await Promise.all([mkdir(join(registry, '..'), { recursive: true }), mkdir(join(settings, '..'), { recursive: true }), mkdir(fixtureBin)]);
  await Promise.all([writeFile(registry, registryBefore), writeFile(settings, settingsBefore)]);

  t.mock.module('@jini-ai/node-adapters/fs', { namedExports: { ...filePorts, createFileLockPort(deps) {
    const port = filePorts.createFileLockPort(deps);
    return { withFileLock(input, options) {
      assert.ok(!input.lockPath.startsWith(join(homedir(), '.gemini') + sep), 'The test must not use the owner’s Gemini config');
      return port.withFileLock(input, options);
    } };
  } } });

  const fixture = await readFile(new URL('./fixtures/agy.mjs', import.meta.url), 'utf8');
  await writeFile(join(fixtureBin, 'agy'), fixture
    .replace('__NODE__', process.execPath)
    .replace("'__REGISTRY__'", JSON.stringify(registry))
    .replace("'__SETTINGS__'", JSON.stringify(settings))
    .replace("'__LAUNCH_LOG__'", JSON.stringify(launchLog)), { mode: 0o700 });
  const isolated = repoLocal ? await sandboxShell(scratch) : undefined;
  const savedEnv = { ...process.env };
  process.env.PATH = fixtureBin + delimiter + savedEnv.PATH;
  process.env.TMPDIR = scratch;
  process.env.JENZI_SHELL_DATA_DIR = profile;
  const workDir = join(homedir(), '.jenzi-agent-' + createHash('sha256').update(profile).digest('hex').slice(0, 24));
  let browser, shell;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        for (const key of ['PATH', 'TMPDIR', 'JENZI_SHELL_DATA_DIR']) {
          if (savedEnv[key] === undefined) delete process.env[key];
          else process.env[key] = savedEnv[key];
        }
        try { await rm(workDir, { recursive: true, force: true }); }
        finally { isolated?.restore(); }
      }
    }
  });
  const { startShell } = await import('../server/start.mjs');
  const { createPortPlan } = await import('../server/port-plan.ts');
  const start = () => startShell({
    portPlan: createPortPlan(Number(process.env.JENZI_PORT ?? '5421'), process.env.JENZI_PORT_RANGE ?? '5421-5429'),
    agyConfigHome, ...(fixtureRepo && { repoRoot: fixtureRepo }),
  });
  shell = await start();
  const call = (tool, input) => fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify({ tool, input }),
  });
  const created = await call('apps.create', { name: 'Scratch app for the first turn' });
  assert.equal(created.status, 200);
  const app = await created.json();
  const setShell = async value => assert.equal((await call('chat.behavior.set', { key: 'shell', value })).status, 200);
  await setShell(false);

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  if (repoLocal) await page.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  await page.addInitScript(() => localStorage.setItem('jenzi-engine-selection:lobby', JSON.stringify({ agentId: 'antigravity' })));
  await page.route('**/api/tools/call', async (route) => {
    if (route.request().postDataJSON()?.tool !== 'agent.inventory') return route.fallback();
    // Simulate a stale picker without the restriction. The API must independently apply the switches.
    await route.fulfill({ json: [{ id: 'antigravity', name: 'Antigravity', available: true, authStatus: 'ok', models: [] }] });
  });
  await page.goto(shell.url + '/agent-chat');
  const chat = page.getByRole('complementary', { name: 'Assistant' });
  const send = async () => {
    await chat.locator('textarea.jini-composer-input').fill('List my Jenzi apps');
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
  };
  assert.equal(await readFile(registry, 'utf8'), registryBefore, 'Nothing is written before the first Antigravity turn');
  const reply = page.waitForRequest(req => req.postDataJSON()?.tool === 'agent.reply.start');
  await send();
  const request = await reply;
  assert.equal(request.postDataJSON().input.message, 'List my Jenzi apps');
  assert.equal(request.postDataJSON().input.selection.agentId, 'antigravity');
  const refusal = await request.response();
  assert.equal(refusal.status(), 400);
  assert.match(await refusal.text(), /full CLI access.*turn on Shell\./);
  assert.equal(await page.getByTestId('agy-setup-approval').count(), 0, 'No approval card appears');
  assert.equal(await page.getByRole('button', { name: 'Allow once' }).count(), 0);
  await assert.rejects(readFile(launchLog, 'utf8'), { code: 'ENOENT' });
  assert.equal(await readFile(registry, 'utf8'), registryBefore, 'No global Jenzi connector or removal of unrelated connectors');
  assert.equal(await readFile(settings, 'utf8'), settingsBefore, 'No new native tool grants');

  // Every switch on again: the same selection registers Jenzi's tools by itself and calls them.
  await setShell(true);
  await page.reload();
  await send();
  await chat.locator('[data-run-status="succeeded"]').waitFor({ timeout: 25_000 });
  assert.equal(await page.getByTestId('agy-setup-approval').count(), 0, 'No approval card appears');
  assert.equal(await page.getByRole('button', { name: 'Allow once' }).count(), 0);

  const launches = (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(launches.length, 1, 'Only the permitted turn can launch agy');
  assert.equal(launches[0].home, savedEnv.HOME);
  assert.equal(launches[0].tool, 'apps.list');
  assert.equal(launches[0].error, false);
  assert.ok(JSON.stringify(launches[0].result).includes(app.id), 'The MCP response contains the real scratch app ID');

  const { mcpServers, untouched } = JSON.parse(await readFile(registry, 'utf8'));
  assert.equal(untouched, 'keep');
  assert.deepEqual(mcpServers.jini, unrelated);
  assert.deepEqual(mcpServers.other, unrelated);
  assert.deepEqual(Object.keys(mcpServers).sort(), ['jenzi', 'jini', 'other']);
  assert.deepEqual(Object.keys(mcpServers.jenzi.env ?? {}), [], 'Per-run bridge secrets are never saved to the registry');
  const { permissions } = JSON.parse(await readFile(settings, 'utf8'));
  assert.deepEqual(permissions.allow, ['mcp(jini/*)', 'command(git)', 'mcp(jenzi/*)']);
});
