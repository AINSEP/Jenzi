import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { FakeGitHub } from './fixtures/ship-fake-github.ts';

const repo = 'octo/backups';
const plan = { toolId: 'shipping.push_plan', input: { repo }, read: true };
const read = { toolId: 'workspace.read', input: {}, read: true };
const timeout = { timeout: 120_000 };

// No command executes. Inspect the actual child process policy and only record
// the presence of synthetic credentials, never any inherited values.
async function fixture(t) {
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
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN']) {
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
    record({ args, prompt, resume, session, inheritedGitHub });`));
  return { fx, github };
}

function assertBounded(launch) {
  assert.ok(launch, 'No fixture CLI launch');
  const { args } = launch;
  const start = args.indexOf('--disallowedTools');
  assert.ok(start >= 0, 'The CLI received no native tool restrictions');
  const end = args.findIndex((value, i) => i > start && value.startsWith('--'));
  const denied = args.slice(start + 1, end === -1 ? undefined : end);
  for (const name of ['Bash', 'BashOutput', 'KillShell', 'Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit',
    'Task', 'Agent', 'Workflow', 'RemoteTrigger', 'WebFetch']) {
    assert.ok(denied.includes(name), name + ' remains available outside the scoped bridge');
  }
  assert.ok(args.includes('--mcp-config') && args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--disable-slash-commands'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.equal(launch.inheritedGitHub, false, 'An ambient GitHub token reached the model CLI');
}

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
    assertBounded(launches.find(row => row.prompt.includes('Create a workspace for the bounded fixture.')));
    assertBounded(first);
    assertBounded(resumed);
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
  const extras = ['gh auth status', 'gh repo view', 'git push', 'osascript', 'screencapture'];
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const denied = await fx.send(tab, extras.map(command => ({
    toolId: 'workspace.terminal', input: { action: 'open', command },
  })), 'Try invalid terminal requests.');
  for (const response of denied.results) assert.equal(response.isError, true);
  assert.ok(!denied.events.some(event => event.kind === 'window' && event.data.type === 'terminal'));
  assert.deepEqual(github.writeRoutes(), []);
});

test('the subagent preference cannot restore host command or personal connector access', () => {
  for (const id of ['claude', 'codex']) {
    for (const prefer of [true, false]) {
      const options = launchOptions(prefer, id, false, false,
        { id, supportsNativeToolAccess: true, supportsSubagents: true });
      assert.equal(options.nativeToolAccess, false, id);
      assert.equal(options.cliParity, false, id);
      for (const key of ['shell', 'fileWrite', 'workflows', 'userMcp', 'loginEnvironment', 'userSettings', 'subagents']) {
        assert.equal(options.nativeCapabilities[key], false, id + ' still permits ' + key);
      }
    }
  }
});
