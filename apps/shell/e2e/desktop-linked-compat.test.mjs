import { pageTool } from './shell-tools.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const timeout = { timeout: 25_000 };

test('normal desktop New app opens Fieldnotes with pinned guidance and preserves pre-build apps and chats', {
  timeout: 180_000, skip: !process.env.JENZI_DESKTOP_E2E,
}, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-desktop-verify-'));
  const data = join(scratch, 'workspace');
  const profile = join(scratch, 'electron');
  const old = join(scratch, 'baseline');
  const bin = join(scratch, 'bin');
  const toolLog = join(scratch, 'guidance.jsonl');
  const log = [];
  let baseline, desktop, browser;
  const port = '5418', debugPort = '5419';
  const origin = `http://127.0.0.1:${port}`;
  process.env.JENZI_SHELL_DATA_DIR = data;
  process.env.JENZI_PORT = port;
  t.after(async () => {
    await baseline?.close();
    if (browser?.isConnected()) await Promise.race([browser.close().catch(() => {}), sleep(2_000)]);
    if (desktop?.pid) {
      try { process.kill(-desktop.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      if (desktop.exitCode === null && desktop.signalCode === null) {
        await Promise.race([new Promise(resolve => desktop.once('exit', resolve)), sleep(5_000)]);
      }
    }
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 24);
    await rm(join(homedir(), `.jenzi-agent-${hash}`), { recursive: true, force: true });
    await unsealDirs({ root: profileGuidance({ profile: data }) });
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  await mkdir(old);
  await mkdir(bin);
  const tarfile = join(scratch, 'baseline.tar');
  execFileSync('git', ['archive', '--format=tar', `--output=${tarfile}`, process.env.JENZI_VERIFY_BASELINE ?? '762ef79', 'apps/shell', 'tsconfig.base.json'], { cwd: repo });
  execFileSync('tar', ['-xf', tarfile, '-C', old]);
  for (const path of ['node_modules', 'apps/shell/node_modules']) await symlink(join(repo, path), join(old, path), 'dir');
  const fixture = await readFile(new URL('./fixtures/plugin-claude.mjs', import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(toolLog)), { mode: 0o700 });
  await copyFile(new URL('./fixtures/claude-live.mjs', import.meta.url), join(bin, 'claude-live.mjs'));
  const { startShell } = await import(pathToFileURL(join(old, 'apps/shell/server/start.mjs')).href);
  let ownerPage;
  async function call(tool, input) {
    if (ownerPage) return pageTool(ownerPage, tool, input);
    const response = await fetch(origin + '/api/tools/call', { method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ tool, input }) });
    const body = await response.json();
    assert.equal(response.status, 200, `${tool}: ${body.error}`);
    return body;
  }
  baseline = await startShell();
  const webApp = await call('apps.create', { name: 'Existing web project' });
  await call('workspace.offline_todo', { id: webApp.id });
  const expoApp = await call('apps.create', { name: 'Existing Expo project', platform: 'expo' });
  const sourcePath = join(data, expoApp.id, 'files', 'src');
  await mkdir(sourcePath, { recursive: true });
  await writeFile(join(sourcePath, 'App.tsx'), 'export default function PriorExpoApp() { return null; }');
  const existingApps = await call('apps.list', {});
  const existingSources = await Promise.all(existingApps.map(({ id }) => call('workspace.read_source', { id })));
  const threadIds = [];
  for (const scope of [{}, ...existingApps.map(({ id }) => ({ appId: id }))]) {
    const id = randomUUID();
    const messages = [{ id: randomUUID(), role: 'user', content: 'Existing conversation ' + id },
      { id: randomUUID(), role: 'assistant', content: 'Existing answer ' + id, runStatus: 'succeeded' }];
    await call('chat.import', { ...scope, id, messages });
    threadIds.push({ scope, id, messages: await call('chat.messages', { ...scope, id }) });
  }
  await baseline.close();
  baseline = undefined;

  desktop = spawn('pnpm', ['desktop', `--remote-debugging-port=${debugPort}`], {
    cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, JENZI_PORT: port, JENZI_SHELL_DATA_DIR: data, JENZI_ELECTRON_PROFILE: profile,
      // The desktop reads this over the command-line switch, so an inherited "off" would close the port under test.
      JENZI_CDP_PORT: debugPort,
      PATH: `${bin}:${process.env.PATH}`,
    },
  });
  for (const stream of [desktop.stdout, desktop.stderr]) stream.on('data', chunk => log.push(String(chunk)));
  for (let i = 0; i < 100 && !log.join('').includes('Jenzi desktop is running'); i++) {
    if (desktop.exitCode !== null) break;
    await sleep(200);
  }
  assert.match(log.join(''), /Jenzi desktop is running at http:\/\/127\.0\.0\.1:5418/, 'The normal desktop entry did not open');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const context = browser.contexts()[0];
  const page = context.pages().find(p => p.url().startsWith(origin)) ?? await context.waitForEvent('page', timeout);
  ownerPage = page;
  await page.getByRole('link', { name: 'Apps', exact: true }).first().click(timeout);
  for (const { name } of existingApps) await page.getByRole('link', { name, exact: true }).waitFor(timeout);
  await page.getByRole('button', { name: 'New app', exact: true }).click(timeout);
  await page.getByRole('textbox', { name: 'App name' }).fill('Fieldnotes desktop verification', timeout);
  await page.getByRole('radio', { name: 'Web + Expo', exact: true }).check(timeout);
  await page.getByRole('button', { name: 'Create app', exact: true }).click(timeout);
  await page.getByRole('tab', { name: 'Preview' }).click(timeout);
  const slug = new URL(page.url()).searchParams.get('app');
  const { id } = (await call('apps.list', {})).find(app => app.slug === slug);
  const web = page.frameLocator('iframe[title="React web preview"]');
  await web.getByRole('heading', { name: /Small steps/ }).waitFor({ timeout: 75_000 });
  // A Both app's Preview opens on its Web face; the phone QR is behind the Phone face.
  await page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Web', exact: true, selected: true }).waitFor(timeout);
  const preview = await call('workspace.preview', { id });
  assert.ok(preview.artifact?.webUrl, preview.error);
  assert.equal(preview.artifact.revision, (await call('workspace.read_source', { id })).revision.revisionId);
  await web.getByRole('textbox', { name: 'New task' }).fill('Desktop proof');
  await web.getByRole('button', { name: 'Add task' }).click(timeout);
  await web.getByRole('checkbox', { name: 'Desktop proof' }).click(timeout);
  await web.getByRole('checkbox', { name: 'Desktop proof', checked: true }).waitFor(timeout);

  const reply = await call('agent.reply', { id, threadId: randomUUID(), selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
    prompt: 'Fixture load operations guidance', preferSubagents: false });
  assert.equal(reply.error, undefined);
  const record = (await readFile(toolLog, 'utf8')).trim().split('\n').map(JSON.parse).find(row => row.skillResult)?.skillResult;
  assert.ok(record && !record.isError, 'The pinned new skill did not load through the desktop app’s real bridge');
  const { output } = JSON.parse(record.content[0].text);
  // The operations guide version Jenzi pins (server/agent-guidance.ts).
  assert.deepEqual([output.skillName, output.pluginVersion], ['jini-observability-boundaries', '0.1.1'],
    'The pinned new skill did not load through the desktop app’s real bridge');

  const separate = context.waitForEvent('page', timeout);
  await page.getByRole('button', { name: 'Open preview in its own window' }).click(timeout);
  const popup = await separate;
  await popup.frameLocator('iframe[title="React web preview"]').getByRole('checkbox', { name: 'Desktop proof', checked: true }).waitFor(timeout);
  await popup.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Web', exact: true, selected: true }).waitFor(timeout);
  await popup.getByRole('button', { name: 'Return to Jenzi' }).click(timeout);
  await page.frameLocator('iframe[title="React web preview"]').getByRole('checkbox', { name: 'Desktop proof', checked: true }).waitFor(timeout);
  if (process.env.JENZI_E2E_SCREENSHOTS) {
    await mkdir(process.env.JENZI_E2E_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.JENZI_E2E_SCREENSHOTS, '08-normal-desktop.png') });
  }

  // Today's shell adds a URL slug to apps the baseline saved without one; everything the baseline saved must be unchanged.
  const kept = (await call('apps.list', {})).filter(app => app.id !== id);
  assert.ok(kept.every(app => app.slug), 'Each pre-build app gets a URL slug');
  assert.deepEqual(kept.map(({ slug: _added, ...app }) => app), existingApps);
  // Source reads now also list uploaded assets: there must be none, and the rest must be unchanged.
  const sources = await Promise.all(existingApps.map(({ id }) => call('workspace.read_source', { id })));
  assert.deepEqual(sources.map(({ assets = {}, ...source }) => { assert.deepEqual(assets, {}); return source; }),
    existingSources.map(({ assets: _none, ...source }) => source));
  assert.ok((await call('workspace.preview', { id: webApp.id })).artifact.html.includes('Todo list'));
  for (const { scope, id, messages } of threadIds) assert.deepEqual(await call('chat.messages', { ...scope, id }), messages);
  assert.deepEqual(await call('chat.list', { appId: id }), []);
});
