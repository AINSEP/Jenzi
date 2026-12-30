import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { permissionsOn, setPermissions } from './fixtures/agent-permissions.mjs';
import { sanitizeCustomModel } from '@jini-ai/agent-runtime';
import { createShippingOperations } from '@jenzi/shipping/server';
import { startTurnWatchdog, turnLimitMs } from '../server/turn-limit.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const model = 'claude-' + 'a'.repeat(124);
const fixture = t => actionFixture(t, { scratchRoot, selectFixtureModel: true, sandbox: true });

function settings(fx) {
  const endpoint = fx.url + '/api/ai-providers/settings';
  const headers = { ...fx.sessionHeaders(), origin: fx.url, 'content-type': 'application/json' };
  return {
    async read() {
      const response = await fetch(endpoint, { headers });
      assert.equal(response.status, 200);
      return response.json();
    },
    save(previous, id) {
      const next = { ...previous, localCli: { ...previous.localCli, modelByAgentId: { claude: id } } };
      return fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ previous, next }) });
    },
  };
}

test('a Jini-accepted 131-character custom model survives settings and reaches the scripted CLI intact',
  { timeout: 80_000 }, async t => {
    assert.equal(sanitizeCustomModel({ id: model }), model);
    const fx = await fixture(t);
    const prefs = settings(fx);
    const saved = await prefs.save(await prefs.read(), model);
    assert.equal(saved.status, 200, await saved.text());
    const readback = await prefs.read();
    assert.equal(readback.localCli.modelByAgentId.claude, model);
    const prompt = 'Report the current fixture session.';
    const response = await fx.request('agent.reply', { prompt, selection: { agentId: 'claude', model } }, 'text/event-stream');
    const stream = await response.text();
    assert.equal(response.status, 200, stream.slice(0, 300));
    const events = parseEvents(stream);
    assert.equal(events.at(-1)?.kind, 'end', JSON.stringify(events.slice(-1)));
    const launches = (await fx.log()).filter(row => row.prompt?.includes(prompt));
    assert.equal(launches.length, 1);
    const { args } = launches[0];
    assert.ok(args.includes('--model'));
    assert.equal(args[args.indexOf('--model') + 1], model);
  });

test('changing a long custom model from chat needs no approval card', { timeout: 80_000 }, async t => {
  const fx = await fixture(t);
  const prefs = settings(fx);
  const step = { toolId: 'settings_set_value',
    input: { namespace: 'core.execution', key: 'localCli.model', scope: 'user', value: model } };
  const changed = await fx.turn([step], undefined, { onApproval: () => 'deny' });
  assert.equal(changed.approvals, 0);
  toolOutput(changed.results[0], step.toolId);
  assert.equal((await prefs.read()).localCli.modelByAgentId.claude, model);
});

test('progressing turns survive 30 minutes by default while explicit owner deadlines still stop work', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const request = new AbortController();
  const start = env => startTurnWatchdog({ requestSignal: request.signal, turnLimit: turnLimitMs(env) });
  const active = start({});
  const limited = start({ JENZI_TURN_LIMIT_MINUTES: '30' });
  try {
    for (let minute = 0; minute < 30; minute++) {
      active.onProgress();
      limited.onProgress();
      t.mock.timers.tick(60_000);
    }
    assert.equal(limited.signal.aborted, true);
    assert.match(limited.signal.reason.message, /30 minutes/);
    assert.equal(active.signal.aborted, false, 'A progressing turn hit the default absolute cutoff');
    active.onProgress();
    t.mock.timers.tick(180_000);
    assert.equal(active.signal.aborted, true);
    assert.match(active.signal.reason.message, /no progress/);
  } finally {
    active.stop();
    limited.stop();
  }
});

test('delegated app tests retain the task runner budget', { timeout: 90_000 }, async t => {
  const fx = await fixture(t);
  const { id } = await fx.call('apps.create', { name: 'Reviewed task budget', platform: 'react' });
  await fx.call('workspace.offline_todo', { id });
  const file = '__tests__/unit/duration.test.mjs';
  await writeFile(join(fx.profile, id, 'files', file), [
    "import test from 'node:test';",
    "import { setTimeout as wait } from 'node:timers/promises';",
    "test('slow but healthy', async () => { await wait(1500); });",
  ].join('\n'));
  // Compress just the offending descriptor deadline. The app runner, idle watchdog,
  // fixture bridge, and the npm child retain their real clocks.
  const schedule = globalThis.setTimeout;
  const clock = t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) =>
    schedule(callback, ms === 150_000 ? 1000 : ms, ...args));
  const step = { toolId: 'workspace.run_tests', input: {} };
  try {
    const turn = await fx.turn([step], id);
    assert.equal(turn.approvals, 0);
    assert.equal(toolOutput(turn.results[0], step.toolId).status, 'passed');
  } finally { clock.mock.restore(); }
});

test('GitHub Pages can plan a compiled public page above 4 MiB without uploading anything', async () => {
  const repository = 'octo/site';
  const connection = { id: 'fixture-connection', providerId: 'github-pages', repository, savedAt: '2026-12-16' };
  const tip = 'a'.repeat(40);
  const html = '<!doctype html><p>' + 'public content '.repeat(280_000) + '</p>';
  const responses = new Map([
    ['/user', { login: 'octo' }],
    ['/repos/octo/site', { visibility: 'public', permissions: { push: true } }],
    ['/repos/octo/site/git/ref/heads/gh-pages', { object: { sha: tip } }],
    ['/repos/octo/site/pages', { source: { branch: 'gh-pages', path: '/' } }],
  ]);
  const ship = createShippingOperations({
    ownerId: 'owner',
    resolveApp: async id => ({ id, name: 'Catalog' }),
    windowBinding: windowId => windowId,
    secrets: {
      shippingRows: async () => [connection],
      openShipping: async () => connection,
      resolveForTool: async () => ({ id: 'fixture-secret', value: 'synthetic-pages-credential' }),
    },
    readSource: async (id, signal, publish) => {
      assert.equal(publish, true);
      return { revision: 'fixture-revision', files: {}, html };
    },
    transport: { http: { send: async ({ request }) => {
      const url = new URL(request.url);
      assert.equal(request.method, 'GET');
      assert.equal(url.origin, 'https://api.github.com');
      assert.ok(responses.has(url.pathname), url.pathname);
      return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(responses.get(url.pathname)) };
    } } },
  });
  const plan = await ship.dispatch('shipping.publish_plan', { id: 'app', windowId: 'owner-window' }, new AbortController().signal);
  assert.equal(plan.tip, tip);
  assert.equal(plan.digest, createHash('sha256').update(html).digest('hex'));
});

for (const words of ['with', 'without']) {
  test(`a CLI reply that ends at its step limit says so, ${words} text written first`, { timeout: 80_000 }, async t => {
    const fx = await fixture(t);
    const response = await fx.request('agent.reply', { prompt: `Fixture step limit ${words} text.`,
      selection: { agentId: 'claude', model: 'claude-sonnet-fixture' } }, 'text/event-stream');
    const stream = await response.text();
    assert.equal(response.status, 200, stream.slice(0, 300));
    assert.match(stream, /This reply reached its step limit\./, stream.slice(-1500));
    assert.match(stream, /Ask Jenzi to continue\./);
    assert.doesNotMatch(stream, /^event: error$/m, stream.slice(-1500));
    assert.equal(parseEvents(stream).at(-1)?.kind, 'end', stream.slice(-1500));
  });
}

test('the assistant settings tools share the persisted multi-agent preference with chat', { timeout: 80_000 }, async t => {
  const fx = await fixture(t);
  const namespace = 'core.interface';
  const key = 'preferSubagents';
  await fx.call('chat.multi_agent_preference', { value: true });
  const changed = await fx.turn([
    { toolId: 'settings_set_value', input: { namespace, key, scope: 'user', value: false } },
    { toolId: 'settings_get_effective', input: { namespace } },
  ], undefined, { onApproval: () => 'deny' });
  assert.equal(changed.approvals, 0);
  toolOutput(changed.results[0], 'settings_set_value');
  const read = toolOutput(changed.results[1], 'settings_get_effective');
  assert.equal(read.data.find(setting => setting.key === key)?.value, false);
  assert.deepEqual(await fx.call('chat.multi_agent_preference', {}), { value: false });
});

test('agent permission preferences save from chat without an action card', { timeout: 80_000 }, async t => {
  const fx = await fixture(t);
  const namespace = 'core.chat';
  const key = 'loginEnvironment';
  const before = await fx.call('chat.behavior.get', {});
  const value = !before[key];
  const changed = await fx.turn([
    { toolId: 'settings_set_value', input: { namespace, key, scope: 'user', value } },
    { toolId: 'settings_get_effective', input: { namespace } },
  ], undefined, { onApproval: () => 'deny' });
  assert.equal(changed.approvals, 0);
  toolOutput(changed.results[0], 'settings_set_value');
  const read = toolOutput(changed.results[1], 'settings_get_effective');
  assert.equal(read.data.find(setting => setting.key === key)?.value, value);
  assert.equal((await fx.call('chat.behavior.get', {}))[key], value);
});

test('the assistant asks before turning on an Agent permission switch that is off', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const namespace = 'core.chat';
  const step = (key, value) => ({ toolId: 'settings_set_value', input: { namespace, key, scope: 'user', value } });
  const stored = async key => (await fx.call('chat.behavior.get', {}))[key];
  const write = async (key, value, decision) => {
    const cards = [];
    const turn = await fx.turn([step(key, value)], undefined,
      { onApproval: card => { cards.push(card.html); return decision; } });
    return { ...turn, cards };
  };

  for (const key of Object.keys(permissionsOn)) {
    // The owner's own Settings switch needs no card.
    await fx.call('chat.behavior.set', { key, value: false });
    assert.equal(await stored(key), false, key);

    const denied = await write(key, true, 'deny');
    assert.equal(denied.approvals, 1, key + ' opened no card');
    assert.match(denied.cards[0], /Change what the assistant can do\?/);
    assert.match(denied.cards[0], /This changes an Agent permissions switch for the assistant on this computer\./);
    assert.match(denied.cards[0], new RegExp(`Permission[\\s\\S]*${key}[\\s\\S]*New setting[\\s\\S]*On`));
    assert.equal(await stored(key), false, key + ' turned on after Deny');

    const allowed = await write(key, true, 'approve');
    assert.equal(allowed.approvals, 1, key);
    toolOutput(allowed.results[0], 'settings_set_value');
    assert.equal(await stored(key), true, key);

    for (const value of [true, false, false]) {
      const quiet = await write(key, value, 'deny');
      assert.equal(quiet.approvals, 0, `${key}: writing ${value} opened a card`);
      toolOutput(quiet.results[0], 'settings_set_value');
      assert.equal(await stored(key), value, key);
    }
    await fx.call('chat.behavior.set', { key, value: true });
  }
});

test('Stop ends a working scripted Claude subagent', { timeout: 80_000 }, async t => {
  const fx = await fixture(t);
  await setPermissions(fx.call, false);
  await fx.call('chat.multi_agent_preference', { value: true });
  const { id } = await fx.call('apps.create', { name: 'Stop delegation', platform: 'react' });
  const { id: threadId } = await fx.call('chat.create', { appId: id });
  const replyId = randomUUID();
  const message = 'Fixture subagent: wait for Stop.';
  const response = await fx.request('agent.reply.start', { id, threadId, replyId, prompt: message, message,
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' } });
  assert.equal(response.status, 202);
  const run = await response.json();
  const started = async () => {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const entry = (await fx.log()).find(row => row.subagent);
      if (entry) return entry;
      await wait(25);
    }
  };
  const worker = await started();
  assert.equal(worker?.subagent, 'working', JSON.stringify(worker));
  await fx.call('agent.reply.stop', { id, threadId, runId: run.runId });
  const deadline = Date.now() + 10_000;
  const alive = () => {
    try { process.kill(worker.pid, 0); return true; }
    catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  };
  while (alive() && Date.now() < deadline) await wait(25);
  assert.equal(alive(), false);
  assert.equal((await fx.call('agent.reply.status', { id, threadId, replyId })).status, 'canceled');
  assert.ok(!(await fx.log()).some(row => row.subagent === 'finished'));
});

test('the assistant can clear the local trace only after owner approval', { timeout: 80_000 }, async t => {
  // Clear the private profile's trace, never the shared trace artifact of a CI shard.
  const previous = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  const fx = await fixture(t).finally(() => {
    if (previous !== undefined) process.env.JENZI_TRACE_SQLITE = previous;
  });
  const { id } = await fx.call('apps.create', { name: 'Trace approval fixture', platform: 'react' });
  const toolId = 'observability_clear_trace';
  const steps = [{ toolId, input: {} }];
  const denied = await fx.turn(steps, id, { onApproval: () => 'deny' });
  assert.equal(denied.approvals, 1);
  assert.match(JSON.stringify(denied.results[0]), /owner denied/i);
  const allowed = await fx.turn(steps, id, { onApproval: () => 'approve' });
  assert.equal(allowed.approvals, 1);
  const value = toolOutput(allowed.results[0], toolId);
  assert.equal(typeof value.removed, 'number');
});
