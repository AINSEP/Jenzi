import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { providerTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { createToolNameMap } from '@jini-ai/core/tool-exposure';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const toolId = 'diagnostics.memory.get';
const wire = createToolNameMap({ toolIds: [toolId] }).wireNameFor({ toolId });
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const options = { scratchRoot, sandbox: true };
const metrics = { memoryBytes: 150_000_000, memoryMetric: 'rss', cpuPercent: null, memoryWarning: false, cpuWarning: false };
const snapshot = { status: 'available', sampleId: 7, sampledAt: 1_800_000_000_000, approximate: true, sharedPreviewIds: [],
  total: metrics, groups: [{ appId: null, status: 'available', canStop: false, ...metrics,
    processes: [{ pid: 100, ppid: 1, role: 'main', memoryBytes: metrics.memoryBytes, memoryMetric: 'rss', cpuPercent: null, cpuWarning: false }] }] };

const frames = items => new Response(items.map(data => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`).join(''), {
  headers: { 'Content-Type': 'text/event-stream' },
});

async function selectHosted(fixture) {
  const { url } = fixture;
  const headers = { origin: url, 'content-type': 'application/json' };
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const credential = await fetch(url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-memory' }) });
  assert.equal(credential.status, 200, await credential.text());
  const settings = url + '/api/ai-providers/settings';
  const local = await (await fetch(settings, { headers })).json();
  const hosted = { ...local, mode: 'byok', byok: { ...provider, model: 'fixture-model', apiKey: '' } };
  const select = async (next, previous) => {
    const response = await fetch(settings, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
    assert.equal(response.status, 200, await response.text());
  };
  await select(hosted, local);
  return () => select(local, hosted);
}

test('diagnostics.memory.get returns the fixture snapshot with zero approvals and preview state unchanged', { timeout: 90_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for the memory fixture');
  let hostedResult;
  let hostedCatalog;
  let samplerReads = 0;
  const providerAdapters = { ...providerTurnAdapters, anthropic: (input, opts) =>
    providerTurnAdapters.anthropic(input, { ...opts, dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async ({ url, init }) => {
        assert.equal(new URL(url).origin, 'https://api.anthropic.com');
        const body = JSON.parse(init.body);
        hostedCatalog ??= body.tools.filter(entry => entry.name === wire);
        const result = body.messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
          .find(item => item.type === 'tool_result' && item.tool_use_id === 'fixture_memory');
        if (result) hostedResult = result;
        return frames([
          { type: 'message_start', message: { id: 'fixture-hosted-memory', usage: { input_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: result
            ? { type: 'text', text: '' } : { type: 'tool_use', id: 'fixture_memory', name: wire, input: {} } },
          { type: 'content_block_delta', index: 0, delta: result
            ? { type: 'text_delta', text: 'Complete.' } : { type: 'input_json_delta', partial_json: '{}' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: result ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 1 } },
          { type: 'message_stop' },
        ]);
      },
    }) };
  const fixture = await actionFixture(t, { ...options, shellOptions: { providerAdapters,
    readMemorySnapshot: async () => { samplerReads++; return snapshot; },
  } });
  const { id } = await fixture.call('apps.create', { name: 'Memory read preview fixture', platform: 'react' });
  await fixture.call('workspace.offline_todo', { id });
  const viewId = randomUUID();
  const session = new AbortController();
  const lease = await fetch(fixture.url + '/api/preview/changes?' + new URLSearchParams({ app: id, view: viewId }),
    { headers: { origin: fixture.url }, signal: session.signal });
  t.after(() => session.abort());
  assert.equal(lease.status, 200);
  const { artifact, leaseVersion } = await fixture.call('workspace.preview', { id, viewId });
  assert.ok(artifact?.revision, 'The preview fixture has a real built revision');
  await fixture.call('workspace.preview_shown', { id, viewId, leaseVersion, visible: true });
  const status = { toolId: 'workspace.preview_status', input: {}, read: true };
  const read = { toolId, input: {}, read: true };
  const local = await fixture.turn([status, read, status], id, { message: 'Read desktop memory without changing my preview.' });
  const before = toolOutput(local.results[0], status.toolId);
  assert.equal(before.shownRevision, artifact.revision);
  assert.deepEqual(toolOutput(local.results[1], toolId), snapshot, 'Local CLI did not return the injected snapshot');
  assert.deepEqual(toolOutput(local.results[2], status.toolId), before);
  assert.equal(local.approvals, 0);
  assert.equal(samplerReads, 1);

  const restoreLocal = await selectHosted(fixture);
  const reply = await fixture.request('agent.reply', { id, prompt: 'Read desktop memory, without changing this preview.',
    windowId: randomUUID(), windowEvents: true }, 'text/event-stream', AbortSignal.timeout(25_000));
  assert.equal(reply.status, 200);
  const sse = await reply.text();
  assert.match(sse, /^event: end$/m, sse);
  assert.equal(hostedCatalog?.length, 1, 'Hosted chat must offer the memory read exactly once');
  const schema = hostedCatalog[0].input_schema;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties ?? {}, {});
  assert.doesNotMatch(sse, /"type":"confirmation"|"kind":"approval(?:_request)?"/);
  assert.ok(hostedResult && !hostedResult.is_error, JSON.stringify(hostedResult));
  const content = typeof hostedResult.content === 'string' ? hostedResult.content : hostedResult.content[0].text;
  assert.deepEqual(JSON.parse(content), snapshot, 'Hosted chat did not return the same injected snapshot');
  assert.equal(samplerReads, 2);
  await restoreLocal();
  const after = await fixture.turn([status], id);
  assert.deepEqual(toolOutput(after.results[0], status.toolId), before);
  session.abort();
});

test("browser-only boot doesn't list the tool", { timeout: 45_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for the browser shell fixture');
  const fixture = await actionFixture(t, options);
  const page = await fixture.page('/apps');
  await page.getByRole('link', { name: 'Apps', exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => typeof window.jenziMemory), 'undefined');
  const steps = ['apps.list', toolId].map(query => ({ toolId: 'search_tools', input: { query } }));
  const { results } = await fixture.turn(steps, undefined, { message: 'Which tools does the browser shell offer?' });
  const hits = results.map(result => {
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content.find(block => block.type === 'text').text);
  });
  assert.ok(hits[0].some(hit => hit.id === 'apps.list'), 'The fixture must inspect a live catalog');
  assert.ok(!hits[1].some(hit => hit.id === toolId), 'Browser-only boot offered the desktop memory tool');
});
