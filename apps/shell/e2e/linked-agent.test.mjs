import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { openExpoWebExport } from './expo-web-export.fixture.mjs';

// Jini seals plugin-cache directories read-only. Only unseal directories
// created in this test's isolated profile and never follow links.
async function unsealScratch(path) {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await unsealScratch(join(path, entry.name));
  }
}

test('signed-in Sonnet changes one shared rule in one linked app', { timeout: 260_000, skip: !process.env.JENZI_SIGNED_IN_E2E }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-linked-agent-'));
  const profileHash = createHash('sha256').update(data).digest('hex').slice(0, 24);
  process.env.JENZI_SHELL_DATA_DIR = data;
  process.env.JENZI_PORT ??= '5411';
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); await shell?.close(); }
    finally {
      await unsealScratch(data);
      await rm(data, { recursive: true, force: true });
      await rm(join(homedir(), '.jenzi-agent-' + profileHash), { recursive: true, force: true });
    }
  });
  shell = await startShell();
  const call = async (tool, input, stream = false) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST',
      headers: { origin: shell.url, 'content-type': 'application/json', accept: stream ? 'text/event-stream' : 'application/json' },
      body: JSON.stringify({ tool, input }),
    });
    assert.equal(response.status, 200, tool);
    return stream ? await response.text() : await response.json();
  };
  const { id } = await call('apps.create', { name: 'Fieldnotes agent proof', platform: 'linked' });
  const before = await call('workspace.read_source', { id });
  const path = 'packages/core/logic.ts';
  const turn = await call('agent.reply', {
    id, threadId: randomUUID(), selection: { agentId: 'claude', model: 'sonnet' }, preferSubagents: false,
    prompt: 'In this linked task project, change maxTitleLength from 100 to 17 in packages/core/logic.ts. Change only that expression, so both clients get the same rule. Use the Jenzi workspace.read and workspace.write_files tools if available, or one native file edit if necessary. Do not download anything or use subagents.',
  }, true);
  const events = turn.split('\n\n').flatMap((part) => {
    const kind = /^event: (.+)$/m.exec(part)?.[1];
    const data = /^data: (.+)$/m.exec(part)?.[1];
    if (!data) return [];
    return [{ kind, value: JSON.parse(data) }];
  });
  const invocations = events.filter(({ kind, value }) => kind === 'agent' && value.kind === 'tool_use').map(({ value }) => value);
  const failures = events.filter(({ kind }) => kind === 'error').map(({ value }) => value);
  assert.deepEqual(failures, [], 'The model turn must reach a successful terminal state');
  assert.ok(invocations.some(({ name, input, bridgeCall }) =>
    name === 'workspace.write_files' || bridgeCall?.name === 'workspace.write_files' || JSON.stringify(input).includes(path)),
  'Observe a workspace.write_files call or native edit for the shared rule');
  assert.ok(!invocations.some(({ input }) => /"command":\s*"[^"]*(?:npm install|npm ci|curl |wget )/.test(JSON.stringify(input) ?? '')));
  const after = await call('workspace.read_source', { id });
  assert.notEqual(after.revision.revisionId, before.revision.revisionId);
  assert.deepEqual(after.files, { ...before.files, [path]: before.files[path].replace('maxTitleLength = 100', 'maxTitleLength = 17') });
  const build = await call('workspace.preview', { id });
  assert.equal(build.artifact?.revision, after.revision.revisionId, build.error);
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1370, height: 926 } });
  await page.goto(shell.url + '/live-preview?app=' + id);
  const expo = await openExpoWebExport(await page.context().newPage(), shell.url, build.artifact.expoUrl);
  for (const frame of [page.frameLocator('iframe[title="React web preview"]'), expo]) {
    await frame.locator('input[maxlength="17"]').waitFor({ timeout: 15_000 });
  }
  if (process.env.JENZI_E2E_SCREENSHOTS) {
    await page.screenshot({ path: resolve(process.env.JENZI_E2E_SCREENSHOTS, '06-agent-shared-rule.png') });
  }
  t.diagnostic('Verified revision ' + after.revision.revisionId.slice(0, 10) + ', tools: ' +
    invocations.map(({ name, bridgeCall }) => bridgeCall?.name ?? name).join(', '));
});
