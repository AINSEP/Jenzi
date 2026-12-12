import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import * as mcp from '@jini-ai/mcp';
import * as filePorts from '@jini-ai/node-adapters/fs';
import { chromium } from 'playwright';
import { sandboxShell } from './sandbox-shell.mjs';

test('the first Antigravity chat waits for owner approval and then calls apps.list', { timeout: 90_000 }, async (t) => {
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

  // Safety net for running against the broken revision. Its unapproved call is
  // reproduced against the fake registry, then stopped before Jini can spawn.
  const legacyAttempts = [];
  t.mock.module('@jini-ai/mcp', { namedExports: { ...mcp, async installOwnedJsonAgent(input) {
    if (input.ctx.home === agyConfigHome) return mcp.installOwnedJsonAgent(input);
    legacyAttempts.push(input.ctx.serverName);
    await mcp.installOwnedJsonAgent({ ...input, ctx: { ...input.ctx, home: agyConfigHome } });
    throw new Error('Fixture stopped the unapproved global registration before spawn');
  } } });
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

  const direct = await call('agent.reply', { selection: { agentId: 'antigravity' }, prompt: 'Do not launch yet' });
  await direct.text();
  assert.deepEqual(legacyAttempts, [], 'Antigravity attempted to register an MCP server without an owner card');
  const unchanged = async () => {
    assert.equal(await readFile(registry, 'utf8'), registryBefore);
    assert.equal(await readFile(settings, 'utf8'), settingsBefore);
    await assert.rejects(readFile(launchLog), { code: 'ENOENT' });
  };
  await unchanged();
  const forged = await call('agent.agy_setup_answer', { token: 'not-an-offer', decision: 'approve' });
  assert.equal(forged.status, 400);
  await unchanged();

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  if (repoLocal) await page.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  await page.addInitScript(() => localStorage.setItem('jenzi-engine-selection:lobby', JSON.stringify({ agentId: 'antigravity' })));
  await page.route('**/api/tools/call', async (route) => {
    if (route.request().postDataJSON()?.tool !== 'agent.inventory') return route.fallback();
    // Bypass vendor inventory/auth probes. The actual turn still goes through the real daemon.
    await route.fulfill({ json: [{ id: 'antigravity', name: 'Antigravity', available: true, authStatus: 'ok', models: [] }] });
  });
  await page.goto(shell.url + '/agent-chat');
  const chat = page.getByRole('complementary', { name: 'Assistant' });
  const send = async () => {
    await chat.getByPlaceholder('Message Jenzi…').fill('List my Jenzi apps');
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const card = page.getByTestId('agy-setup-approval');
  await send();
  await card.waitFor({ state: 'visible', timeout: 8_000 });
  await unchanged();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await card.waitFor({ state: 'hidden' });
  await unchanged();

  await page.reload();
  await send();
  await card.waitFor({ state: 'visible', timeout: 8_000 });
  await unchanged();
  const reply = page.waitForRequest(req => req.postDataJSON()?.tool === 'agent.reply.start');
  await card.getByRole('button', { name: 'Allow once' }).click();
  assert.equal((await reply).postDataJSON().input.message, 'List my Jenzi apps');
  await chat.locator('[data-run-status="succeeded"]').waitFor({ timeout: 25_000 });

  const launches = (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(launches.length, 1, 'Only the approved first turn can launch agy');
  assert.equal(launches[0].home, savedEnv.HOME);
  assert.equal(launches[0].tool, 'apps.list');
  assert.equal(launches[0].error, false);
  assert.ok(JSON.stringify(launches[0].result).includes(app.id), 'The MCP response contains the real scratch app ID');

  const { mcpServers, untouched } = JSON.parse(await readFile(registry, 'utf8'));
  assert.equal(untouched, 'keep');
  assert.deepEqual(mcpServers.jini, unrelated);
  assert.deepEqual(mcpServers.other, unrelated);
  assert.deepEqual(Object.keys(mcpServers).sort(), ['jenzi', 'jini', 'other']);
  assert.deepEqual(Object.keys(mcpServers.jenzi.env ?? {}), []);
  const { permissions } = JSON.parse(await readFile(settings, 'utf8'));
  assert.deepEqual(permissions.allow, ['mcp(jini/*)', 'command(git)', 'mcp(jenzi/*)']);

  await browser.close();
  browser = undefined;
  await shell.close();
  shell = await start();
  const reread = await call('agent.agy_setup_offer', {});
  assert.equal(reread.status, 200);
  assert.deepEqual(await reread.json(), {}, 'The server remembers approval after a restart');
});
