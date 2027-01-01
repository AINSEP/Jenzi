import assert from 'node:assert/strict';
import { test } from 'node:test';
import { META_TOOLS } from '@jini-ai/mcp';
import { actionFixture } from './action-fixture.mjs';

const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };

/** A hosted provider that asks for the given tools by ID, whatever the catalog advertised. */
function scriptedProvider(script) {
  return { async anthropic({ onEvent, system }, { executeTool }) {
    script.system = system;
    script.results = [];
    for (const [index, { toolId, input, read }] of script.steps.entries()) {
      const call = { id: 'call-' + index, name: read ? META_TOOLS.executeReadonly : META_TOOLS.execute, input: { toolId, input } };
      onEvent({ type: 'tool_use', ...call });
      const result = await executeTool(call);
      script.results.push(result);
      onEvent({ type: 'tool_result', toolUseId: call.id, content: JSON.stringify(result.content), isError: result.isError });
    }
    onEvent({ type: 'text_delta', delta: 'Done.' });
    return { stopReason: 'end_turn', toolTurns: 1 };
  } };
}

async function selectProvider(fx) {
  const headers = { ...fx.sessionHeaders(), origin: fx.url, 'content-type': 'application/json' };
  const saved = await fetch(fx.url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-edit-setting' }) });
  assert.equal(saved.status, 200);
  const url = fx.url + '/api/ai-providers/settings';
  const previous = await (await fetch(url, { headers })).json();
  const next = { ...previous, mode: 'byok', byok: { ...provider, model: 'fixture-edit-setting', apiKey: '' } };
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ next, previous }) })).status, 200);
}

for (const mode of ['CLI', 'hosted provider']) {
  test(`"Jenzi-wide chat can edit apps" decides what the ${mode} chat may change`, { timeout: 90_000 }, async t => {
    const script = { steps: [] };
    const hosted = mode !== 'CLI';
    const fx = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
      selectFixtureModel: !hosted, shellOptions: { providerAdapters: scriptedProvider(script) } });
    if (hosted) await selectProvider(fx);
    async function run(steps, id) {
      if (!hosted) return (await fx.turn(steps, id)).results;
      script.steps = steps;
      const reply = await fx.call('agent.reply', { id, prompt: 'Run the scripted tools.' });
      assert.equal(reply.error, undefined);
      return script.results;
    }
    const names = async () => (await fx.call('apps.list', {})).map(app => app.name);
    const create = name => ({ toolId: 'apps.create', input: { name, platform: 'react' } });
    const list = { toolId: 'apps.list', input: {}, read: true };

    const on = await run([list, create('While on')]);
    assert.deepEqual(on.map(result => !!result.isError), [false, false], JSON.stringify(on));
    assert.deepEqual(await names(), ['While on']);

    await fx.call('settings.chat_edits.set', { enabled: false, previous: true });
    const off = await run([list, create('While off')]);
    assert.deepEqual(off.map(result => !!result.isError), [false, true], JSON.stringify(off));
    assert.deepEqual(await names(), ['While on']);

    // The setting is about Jenzi-wide chat. An app's own chat still edits that app.
    const [{ id }] = await fx.call('apps.list', {});
    const [written] = await run([{ toolId: 'workspace.write_files', input: { files: [{ path: 'web/src/main.jsx', content: 'export {};' }] } }], id);
    assert.ok(!written.isError, JSON.stringify(written));

    await fx.call('settings.chat_edits.set', { enabled: true, previous: false });
    const again = await run([create('Back on')]);
    assert.ok(!again[0].isError, JSON.stringify(again));
    assert.deepEqual((await names()).sort(), ['Back on', 'While on']);
  });
}
