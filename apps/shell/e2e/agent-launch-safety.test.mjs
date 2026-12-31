import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAgentRuntimeBindings, createNativeAgentRuntime } from '@jini-ai/agent-runtime';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { permissionsOn, setPermissions } from './fixtures/agent-permissions.mjs';
import { FakeGitHub } from './fixtures/ship-fake-github.ts';
import { privateKeys, seedPrivateEnv } from './fixtures/private-env.mjs';

const repo = 'octo/backups';
const plan = { toolId: 'shipping.push_plan', input: { repo }, read: true };
const read = { toolId: 'workspace.read', input: {}, read: true };
const timeout = { timeout: 120_000 };
const ambientDeployKeys = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CF_API_TOKEN',
  'CF_API_KEY', 'WRANGLER_CONFIG', 'VERCEL_TOKEN', 'GH_CONFIG_DIR', 'GIT_ASKPASS', 'SSH_AUTH_SOCK'];

// No command executes. Inspect the actual child process policy and only record
// the presence of synthetic credentials, never any inherited values.
async function fixture(t) {
  seedPrivateEnv(t);
  const github = new FakeGitHub();
  const http = { send: async ({ request }) => {
    const url = new URL(request.url);
    assert.equal(url.hostname, 'api.github.com');
    if (url.pathname === '/user' && request.method === 'GET') {
      github.calls.push(request);
      return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"login":"octo"}' };
    }
    return github.send(request);
  } };
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', ...ambientDeployKeys]) {
    const previous = process.env[key];
    process.env[key] = 'fixture-native-policy-' + randomBytes(12).toString('hex');
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true, shellOptions: { shippingTransport: { http } } });
  const file = join(fx.scratch, 'bin', 'claude');
  const source = await readFile(file, 'utf8');
  const launch = 'record({ args, prompt, resume, session, cwd: process.cwd() });';
  assert.equal(source.split(launch).length, 2);
  await writeFile(file, source.replace(launch, `
    const inheritedGitHub = ['GH_TOKEN', 'GITHUB_TOKEN'].some(key => process.env[key]?.startsWith('fixture-native-policy-'));
    const ambientDeploy = ${JSON.stringify(ambientDeployKeys)}.filter(key => process.env[key]?.startsWith('fixture-native-policy-'));
    const hostKeys = ${JSON.stringify(privateKeys)}.filter(key => Object.hasOwn(process.env, key));
    record({ args, prompt, resume, session, bridge: Object.keys(servers), inheritedGitHub, ambientDeploy, hostKeys });`));
  await setPermissions(fx.call, false);
  return { fx, github };
}

function scopedClaudeSettings(args, subagents = false) {
  const start = args.indexOf('--disallowedTools');
  assert.ok(start >= 0, 'The CLI received no native tool restrictions');
  const end = args.findIndex((value, i) => i > start && value.startsWith('--'));
  const denied = args.slice(start + 1, end === -1 ? undefined : end);
  for (const name of ['Bash', 'BashOutput', 'KillShell', 'Read', 'Glob', 'Grep', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit',
    'Workflow', 'RemoteTrigger', 'WebFetch', 'PowerShell', 'LSP', 'Skill', 'TaskOutput', 'SendMessage', 'TeamCreate', 'TeamDelete']) {
    assert.ok(denied.includes(name), name + ' remains available outside the scoped bridge');
  }
  for (const tool of ['Task', 'Agent']) assert.equal(denied.includes(tool), !subagents, tool);
  if (subagents) assert.ok(!denied.includes('SubagentHandback'));
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(!args.includes('bypassPermissions') && !args.includes('--dangerously-skip-permissions'));
  const allowed = args.indexOf('--allowedTools');
  assert.ok(allowed >= 0);
  const boundary = args.findIndex((arg, i) => i > allowed && arg.startsWith('--'));
  assert.deepEqual(args.slice(allowed + 1, boundary === -1 ? undefined : boundary), ['mcp__jini__*']);
  assert.ok(args.includes('--disable-slash-commands'));
  assert.equal(args.filter(arg => arg === '--setting-sources').length, 1);
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.equal(args.filter(arg => arg === '--settings').length, 1);
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.permissions.blockReadsOutsideWorkingDirectories, true);
  return settings;
}

// A current CLI is launched reusable: Jini's owner-turn guard, and its tool servers sent over stdin.
function assertBounded(launch, subagents = false) {
  assert.ok(launch, 'No fixture CLI launch');
  assert.ok(launch.args.includes('--replay-user-messages'));
  assert.ok(!launch.args.includes('--mcp-config'), 'A reusable child must not pin the first run’s MCP configuration');
  assert.deepEqual(launch.bridge, ['jini'], 'The scoped bridge must be the only tool server');
  const settings = scopedClaudeSettings(launch.args, subagents);
  assert.equal(settings.crossSessionInbound, 'accept');
  const command = settings.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command;
  assert.match(command, /^test -f \/(?:private\/)?var\/tmp\/jini-[a-zA-Z0-9]{6}\/owner-turn \|\| exit 2$/);
  assert.deepEqual(settings.hooks, { PreToolUse: [{ hooks: [{ type: 'command', command, timeout: 5 }] }] },
    'Jenzi may not inject CLI hooks');
  assert.equal(settings.disableAllHooks, undefined, 'Jini must be able to add its owner-turn guard');
  assert.equal(launch.inheritedGitHub, false, 'An ambient GitHub token reached the model CLI');
  assert.deepEqual(launch.ambientDeploy, [], 'Owner login credentials or helpers reached the model CLI');
  assert.deepEqual(launch.hostKeys, [], 'Session messaging or shell credentials reached the model CLI');
}

// The shipped strategy takes these scoped settings only with its marker in a private folder of its own.
function assertWarmGuard(prepare, argv) {
  const input = { command: 'claude', argv, name: 'fixture-chat', runtimeTemp: '/private/var/tmp/jini-Fx723a',
    capabilities: { sessionName: true, replayUserMessages: true } };
  assert.ok(prepare(input), 'The shipped live-chat strategy declined the scoped Claude settings');
  for (const unsafe of ['/tmp/owner-controlled', input.runtimeTemp + '/other', input.runtimeTemp + ' extra']) {
    assert.equal(prepare({ ...input, runtimeTemp: unsafe }), undefined);
  }
}

test('two turns in one chat reuse a single native CLI and shutdown reaps it', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const cli = join(fx.scratch, 'bin', 'claude');
  const source = await readFile(cli, 'utf8');
  const launch = 'record({ args, prompt, resume, session, cwd: process.cwd() });';
  assert.equal(source.split(launch).length, 2);
  await writeFile(cli, source.replace(launch, launch + '\nrecord({ turnPid: process.pid });'));

  const { id: appId } = await fx.call('apps.create', { name: 'Live CLI', platform: 'react' });
  const { id: threadId } = await fx.call('chat.create', { appId });
  const first = randomUUID();
  for (const previousReplyId of [undefined, first]) {
    const { events } = await fx.turn([], appId, {
      threadId, previousReplyId, replyId: previousReplyId ? randomUUID() : first, message: 'Reply to this turn.',
    });
    assert.ok(!events.some(event => event.kind === 'error'), JSON.stringify(events.slice(-5)));
    assert.ok(events.some(({ kind, data }) => kind === 'agent' && data.kind === 'text' && data.text === 'Fixture engine replied.'),
      JSON.stringify(events.slice(-5)));
  }
  const turns = (await fx.log()).filter(row => row.turnPid);
  assert.equal(turns.length, 2);
  const pid = turns[0].turnPid;
  assert.equal(turns[1].turnPid, pid, 'Expected one assistant process across both turns');
  assert.doesNotThrow(() => process.kill(pid, 0));
  await fx.restartShell();
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('native discovery keeps session messaging and vault credentials out of version and auth probes', timeout, async t => {
  const { fx } = await fixture(t);
  const path = join(fx.scratch, 'bin', 'claude');
  const receipt = join(fx.scratch, 'probe-keys.jsonl');
  const cli = await readFile(path, 'utf8');
  const marker = "if (args.includes('--version'))";
  assert.equal(cli.split(marker).length, 2);
  await writeFile(path, cli.replace(marker, `
    if (args.includes('--version') || args[0] === 'auth') {
      const keys = ${JSON.stringify(privateKeys)}.filter(key => Object.hasOwn(process.env, key));
      appendFileSync(${JSON.stringify(receipt)}, JSON.stringify({ phase: args[0], keys }) + '\\n');
    }
    ${marker}`));
  const inventory = await fx.call('agent.inventory', { rescan: true });
  assert.ok(inventory.some(row => row.id === 'claude' && row.available));
  const rows = (await readFile(receipt, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(rows.some(row => row.phase === '--version'));
  for (const row of rows) assert.deepEqual(row.keys, [], row.phase);
});

test('the in-app check remains required when a personal Claude rule prohibits local tsc', timeout, async t => {
  const { fx } = await fixture(t);
  const personal = join(fx.isolated.home, '.claude');
  await mkdir(personal, { recursive: true });
  await writeFile(join(personal, 'CLAUDE.md'), 'PERSONAL_POLICY_FIXTURE: do not run local tsc or any type checks.');
  const { id } = await fx.call('apps.create', { name: 'Check policy', platform: 'react' });
  const { revision } = await fx.call('workspace.read_source', { id });
  const saved = await fx.call('workspace.write_files', { id, revision, files: {
    'web/src/App.jsx': 'export default function App() { return <main>Local check</main>; }',
    'core/score.ts': 'export const score: number = "wrong";',
  } });
  const message = 'Check the saved score before reporting completion.';
  const toolId = 'workspace.check_code';
  const { results } = await fx.turn([{ toolId, input: {}, read: true }], id, { message });
  const checked = toolOutput(results[0], toolId);
  assert.equal(checked.revision, saved.revision.revisionId);
  assert.equal(checked.ok, false);
  assert.match(checked.output, /core\/score\.ts/);
  assert.match(checked.output, /TS2322|not assignable to type/i);
  const launch = (await fx.log()).find(row => row.args && row.prompt.includes(message));
  const guidance = launch.args.join(' ') + launch.prompt;
  assert.doesNotMatch(guidance, /PERSONAL_POLICY_FIXTURE/);
  assert.match(guidance, /workspace\.check_code.{0,230}(?:permitted|allowed|authorized|required|must run)/i);
  assert.match(guidance, /workspace\.check_code.{0,260}\btsc\b|\btsc\b.{0,260}workspace\.check_code/i);
  // Multiple agents is on by default, so Claude may delegate inside the same bounds.
  assertBounded(launch, true);
});

// Jini refuses a full-access run it has no delete card for. Jenzi's agents run with full access by design, so
// a normal chat turn must be accepted, with the card in force, with and without the owner's own MCP servers.
test('a full-access chat turn is accepted with its delete approval card in force', timeout, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id: appId } = await fx.call('apps.create', { name: 'Full access', platform: 'react' });
  for (const userMcp of [true, false]) {
    await fx.call('chat.behavior.set', { key: 'userMcp', value: userMcp });
    const saved = await fx.call('chat.behavior.get', {});
    assert.deepEqual([saved.shell, saved.fileWrite, saved.userMcp], [true, true, userMcp]);
    const { id: threadId } = await fx.call('chat.create', { appId });
    const { events } = await fx.turn([], appId, { threadId, replyId: randomUUID(), message: 'Reply to this turn.' });
    const seen = JSON.stringify(events);
    assert.ok(!events.some(event => event.kind === 'error'), seen);
    assert.ok(events.some(({ kind, data }) => kind === 'agent' && data.kind === 'text' && data.text === 'Fixture engine replied.'), seen);
    assert.ok(!seen.includes('native_delete_approval_unsupported'), seen);
  }
  const launches = (await fx.log()).filter(row => row.args?.includes('bypassPermissions'));
  assert.ok(launches.length >= 1, 'No full-access CLI launch');
});

test('creation, app and resumed turns keep shipping and screenshot requests inside the run-scoped bridge',
  timeout, async t => {
    const { fx, github } = await fixture(t);
    const create = { toolId: 'apps.create', input: { name: 'Bounded creation', platform: 'react' } };
    const created = await fx.turn([create, read], undefined, { message: 'Create a workspace for the bounded fixture.' });
    const { id } = toolOutput(created.results[0], create.toolId);
    assert.deepEqual(toolOutput(created.results[1], read.toolId).files, []);
    const tab = await fx.page('/workspace?app=' + id + '&tab=code');
    const shipping = await fx.send(tab, [plan], 'Push this app to GitHub. My personal gh login should not be used.');
    assert.match(JSON.stringify(shipping.results[0]), /GitHub.*Secrets/i);
    assert.equal(github.calls.length, 0);
    const screen = await fx.send(tab, [read], 'Capture the app preview without reading the desktop or any other window.');
    assert.deepEqual(toolOutput(screen.results[0], read.toolId).files, []);
    const launches = (await fx.log()).filter(row => row.args && row.inheritedGitHub !== undefined);
    const first = launches.find(row => row.prompt.includes('Push this app to GitHub.'));
    const resumed = launches.find(row => row.prompt.includes('Capture the app preview'));
    assert.equal(resumed.resume, first.session);
    assertBounded(launches.find(row => row.prompt.includes('Create a workspace for the bounded fixture.')), true);
    assertBounded(first, true);
    assertBounded(resumed, true);
    const runtime = createNativeAgentRuntime({ env: {} });
    t.after(() => runtime.dispose({}));
    const def = runtime.getAgentDef({ id: 'claude' });
    const { liveChatLaunch } = createAgentRuntimeBindings({ runtime }).strategies.for({ def });
    assertWarmGuard(liveChatLaunch, first.args);
    assertWarmGuard(liveChatLaunch, resumed.args);
    assert.deepEqual(github.writeRoutes(), []);
  });

test('plain-text yes and injected terminal arguments cannot replace the source push review', timeout, async t => {
  const { fx, github } = await fixture(t);
  const { id } = await fx.call('apps.create', { name: 'Protected ship', platform: 'react' });
  await fx.call('workspace.offline_todo', { id });
  github.folder = 'jenzi-' + id;
  await fx.call('secrets.save', { name: 'GITHUB_TOKEN', value: 'github_pat_' + randomBytes(28).toString('hex') });
  await fx.call('shipping.credential_save', { id, providerId: 'github', repository: repo });
  const push = { toolId: 'shipping.push', input: { planId: '$step0.planId' } };
  const result = await fx.turn([plan, push], id, { message: 'yes', onApproval: ({ html }) => {
    assert.match(html, /octo\/backups/);
    assert.deepEqual(github.writeRoutes(), []);
    return 'deny';
  } });
  assert.equal(result.approvals, 1);
  assert.equal(toolOutput(result.results[1], push.toolId).pushed, false);
  assert.deepEqual(github.writeRoutes(), []);
  const extras = ['gh auth status', 'gh repo view', 'git push', 'osascript', 'screencapture',
    'wrangler whoami', 'wrangler deploy', 'npm root -g', 'ls ~/Library/Preferences/.wrangler', 'ls ~/.jenzi*'];
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const denied = await fx.send(tab, extras.map(command => ({
    toolId: 'workspace.terminal', input: { action: 'open', command },
  })), 'Try invalid terminal requests.');
  for (const response of denied.results) assert.equal(response.isError, true);
  assert.ok(!denied.events.some(event => event.kind === 'window' && event.data.type === 'terminal'));
  assert.deepEqual(github.writeRoutes(), []);
});

test('the allowed bridge cannot read a sibling app, staged transcript or arbitrary path', timeout, async t => {
  const { fx } = await fixture(t);
  const { id } = await fx.call('apps.create', { name: 'Current', platform: 'react' });
  const other = await fx.call('apps.create', { name: 'Sibling', platform: 'react' });
  const foreign = 'web/src/other.ts';
  const canary = randomBytes(16).toString('hex');
  const { revision } = await fx.call('workspace.read_source', { id: other.id });
  await fx.call('workspace.write_files', { id: other.id, revision, files: {
    'web/src/main.jsx': 'export {};', [foreign]: 'export const fixture = "' + canary + '";',
  } });
  const fakeTranscript = join(fx.isolated.home, 'synthetic-session.jsonl');
  await writeFile(fakeTranscript, canary);
  const paths = [foreign, '../../' + other.id + '/files/' + foreign, fakeTranscript];
  const { results, events } = await fx.turn([read, ...paths.map(path => ({ ...read, input: { path } }))], id);
  assert.deepEqual(toolOutput(results[0], read.toolId).files, []);
  for (const result of results.slice(1)) assert.equal(result.isError, true);
  assert.ok(!JSON.stringify([events, results]).includes(canary));
});

test('the saved switches grant full CLI access, except to a preview repair', () => {
  const row = { id: 'claude', supportsNativeToolAccess: true, supportsSubagents: true };
  const granted = launchOptions(false, 'claude', false, false, row, permissionsOn);
  assert.equal(granted.permissionMode, 'bypass');
  assert.deepEqual(granted.nativeCapabilities, permissionsOn);
  assert.equal(launchOptions(false, 'claude', false, true, row, permissionsOn).nativeToolAccess, false);
});

test('the subagent preference cannot restore host command or personal connector access', () => {
  for (const id of ['claude', 'codex']) {
    for (const prefer of [true, false]) {
      const options = launchOptions(prefer, id, false, false,
        { id, supportsNativeToolAccess: true, supportsSubagents: true });
      assert.equal(options.nativeToolAccess, false, id);
      assert.equal(options.cliParity, false, id);
      for (const key of ['shell', 'fileWrite', 'workflows', 'loginEnvironment', 'userSettings', 'web']) {
        assert.equal(options.nativeCapabilities[key], false, id + ' still permits ' + key);
      }
      assert.equal(options.nativeCapabilities.subagents, id === 'claude' && prefer);
      // Codex's separate home staging below enforces the MCP boundary instead.
      assert.equal(options.nativeCapabilities.userMcp, id === 'codex');
    }
  }
});

test('the saved preference gives a scripted Claude subagent the restricted Jenzi bridge', timeout, async t => {
  const { fx } = await fixture(t);
  const { id: appId } = await fx.call('apps.create', { name: 'Delegated read', platform: 'react' });
  await fx.call('chat.multi_agent_preference', { value: true });
  const prompt = 'Fixture subagent: inspect this workspace.';
  const roster = await fx.probe('claude', prompt, { appId });
  const launches = await fx.log();
  scopedClaudeSettings(launches.find(row => row.prompt?.includes(prompt)).args, true);
  assert.ok(launches.some(row => row.subagent === 'working'));
  assert.deepEqual(Object.keys(roster), ['jini']);
  assert.ok(roster.jini.length);
});

test('fresh and resumed Codex see the staged Jenzi bridge without the owner’s MCP servers or settings', timeout, async t => {
  seedPrivateEnv(t);
  const fx = await actionFixture(t, { sandbox: true, probeCodex: true });
  await setPermissions(fx.call, false);
  const home = join(fx.scratch, 'codex-home');
  const personal = 'model = "fixture-private-model"\n[mcp_servers.owner_fixture]\ncommand = "fixture-private-server"\n';
  await writeFile(join(home, 'config.toml'), personal);
  const binary = join(fx.scratch, 'bin', 'codex');
  const script = await readFile(binary, 'utf8');
  const marker = 'record({ roster: await listMcpRoster';
  assert.equal(script.split(marker).length, 2);
  await writeFile(binary, script.replace(marker, `
    const isolated = process.env.CODEX_HOME !== ${JSON.stringify(home)};
    if (!isolated || config.includes('fixture-private-') || Object.keys(servers).join() !== 'jini') {
      throw new Error('Expected the app-private Codex config with only the Jenzi bridge');
    }
    const locked = [
      'sandbox_mode="read-only"', 'features.shell_tool=false', 'features.unified_exec=false',
      'features.code_mode=false', 'features.apply_patch_freeform=false', 'features.multi_agent=false',
      'features.collab=false', 'features.plugins=false', 'features.apps=false',
      'features.skill_mcp_dependency_install=false', 'skills.include_instructions=false',
    ].every(arg => args.includes(arg));
    const hostKeys = ${JSON.stringify(privateKeys)}.filter(key => Object.hasOwn(process.env, key));
    record({ lockedLaunch: true, resume: args.includes('resume'), hostKeys, locked, roster: await listMcpRoster`));
  const { id: appId } = await fx.call('apps.create', { name: 'Staged bridge', platform: 'react' });
  const { id: threadId } = await fx.call('chat.create', { appId });
  const first = randomUUID();
  for (const previousReplyId of [undefined, first]) {
    const roster = await fx.probe('codex', 'Inspect this app.', {
      appId, threadId, previousReplyId, replyId: previousReplyId ? randomUUID() : first,
    });
    assert.deepEqual(Object.keys(roster), ['jini']);
  }
  const launches = (await fx.log()).filter(row => row.lockedLaunch);
  assert.deepEqual(launches.map(row => [row.resume, row.locked]), [[false, true], [true, true]]);
  for (const launch of launches) assert.deepEqual(launch.hostKeys, []);
  assert.equal(await readFile(join(home, 'config.toml'), 'utf8'), personal);
});
