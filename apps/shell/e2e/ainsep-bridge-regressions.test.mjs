import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createCommandSurface, META_TOOLS } from '@jini-ai/mcp';
import { ainsepRegistrations, browserGate } from '../server/ainsep-tools.ts';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture } from './action-fixture.mjs';

const fixture = name => new URL('./fixtures/ainsep-bridge-' + name, import.meta.url);
const describe = name => ['describe_tool', { id: 'ainsep.' + name }];
const use = (readOnly, name, input) => [readOnly ? 'execute_readonly_delegated_tool' : 'execute_delegated_tool',
  { toolId: 'ainsep.' + name, input }];
const data = result => result.structuredContent ?? JSON.parse(result.content[0].text);
const ok = result => assert.ok(result && !result.isError, JSON.stringify(result));

test('AINSEP internal gates validate and forward the nested browser envelope', async () => {
  const calls = [];
  const run = { id: 'fixture-run' };
  const principal = { id: 'fixture-owner', roles: ['owner'] };
  const gates = ainsepRegistrations(() => ({ ainsep: { call(id, args, readOnly) {
    calls.push({ id, args, readOnly });
    return { forwarded: true };
  } } }), principal.id);
  const surface = createCommandSurface({ commands: gates.map(({ descriptor }) => descriptor),
    dispatch: ({ toolId, input }) => gates.find(row => row.descriptor.id === toolId).handler({
      run, principal, input, signal: new AbortController().signal,
    }) });
  const invoke = (name, toolId, input) => surface.call({ name, input: { toolId, input } });
  const read = { id: 'ainsep.browser_snapshot', arguments: { tabId: 27 } };
  const action = { id: 'ainsep.browser_open', arguments: { url: 'https://example.invalid/' } };
  const valid = await Promise.all([
    invoke(META_TOOLS.executeReadonly, browserGate.read, read),
    invoke(META_TOOLS.execute, browserGate.action, action),
  ]);
  assert.ok(valid.every(result => !result.isError), JSON.stringify(valid));
  assert.deepEqual(calls, [
    { id: read.id, args: read.arguments, readOnly: true },
    { id: action.id, args: action.arguments, readOnly: false },
  ]);
  for (const invalid of [{ id: read.id }, { id: read.id, arguments: 'invalid' }]) {
    const result = await invoke(META_TOOLS.executeReadonly, browserGate.read, invalid);
    assert.match(result.content[0].text, /invalid_command_arguments/);
  }
  assert.equal((await invoke(META_TOOLS.executeReadonly, browserGate.action, action)).isError, true);
  assert.equal(calls.length, 2);
});

async function lane(t, { media = false } = {}) {
  const { sessionHeaders, url, profile, isolated, log } = await actionFixture(t, { sandbox: true, probeCodex: true });
  // Both scripted CLIs import this single module from their private bin directory.
  // Keep each CLI's actual server parsing and replace only the roster probe.
  const bin = join(dirname(profile), 'bin');
  await copyFile(fixture('client.mjs'), join(bin, 'mcp-tool-roster.mjs'));
  const configHome = join(isolated.home, '.local/share/ainsep');
  const entry = join(configHome, 'stub.mjs');
  await mkdir(configHome, { recursive: true });
  await copyFile(fixture('companion.mjs'), entry);
  const catalog = JSON.parse(await readFile(fixture('descriptors.json'), 'utf8'));
  if (media) catalog.mediaFixture = { module: fixture('media.mjs').href, chromium: process.env.JENZI_E2E_CHROMIUM,
    browsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH };
  await writeFile(join(configHome, 'catalog.json'), JSON.stringify(catalog));
  await writeFile(join(configHome, 'companion.json'), JSON.stringify({ schema: 1, node: process.execPath, entry }));

  return async function run(operations, agentId = 'claude') {
    const out = join(dirname(profile), 'browser-wire-' + randomUUID() + '.json');
    await writeFile(join(bin, 'bridge-audit.json'), JSON.stringify({ out, operations }));
    const target = randomUUID();
    const message = 'Fixture tool roster ' + target;
    const response = await fetch(url + '/api/tools/call', {
      method: 'POST', headers: { ...sessionHeaders(), origin: url, 'content-type': 'application/json',
        'sec-fetch-site': 'same-origin', accept: 'text/event-stream' },
      body: JSON.stringify({ tool: 'agent.reply', input: { prompt: message, message, windowId: randomUUID(),
        threadId: randomUUID(), replyId: randomUUID(), selection: {
          agentId, model: agentId === 'claude' ? 'claude-sonnet-fixture' : 'gpt-6.1-sol',
        }, preferSubagents: false } }),
    });
    const stream = await response.text();
    assert.equal(response.status, 200, stream);
    assert.match(stream, /^event: end$/m);
    assert.doesNotMatch(stream, /^event: error$/m);
    const report = (await log()).find(row => row.rosterTarget === target);
    assert.ok(report, 'The scripted engine did not attempt the bridge audit.');
    assert.equal(report.rosterError, undefined);
    const replies = JSON.parse(await readFile(out, 'utf8'));
    assert.equal(replies.length, operations.length, JSON.stringify(replies));
    assert.ok(replies.every(x => !x.clientError), JSON.stringify(replies));
    return replies;
  };
}

test('AINSEP handoff waits longer than five seconds', { timeout: 45_000 }, async t => {
  // Keep the verifier's 6.5s wait real. Compress only the two-minute Jenzi
  // handoff budget to verify its expiry and cancellation over the MCP wire.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => timeout(ms === 120_000 ? 8_000 : ms));
  const run = await lane(t);
  const [request, wait, next, pending, afterExpiry] = await run([
    use(false, 'browser_handoff', { tabId: 27, action: 'request', reason: 'manual' }),
    use(false, 'browser_handoff', { tabId: 27, action: 'wait' }),
    use(true, 'browser_snapshot', { tabId: 27 }),
    use(false, 'browser_handoff', { tabId: 28, action: 'wait' }),
    use(true, 'browser_snapshot', { tabId: 29 }),
  ]);
  ok(request);
  ok(next);
  assert.ok(!wait.isError, 'browser_handoff wait failed while the owner was taking more than five seconds: ' + JSON.stringify(wait));
  assert.equal(data(wait).status, 'ready');
  ok(pending);
  assert.equal(data(pending).status, 'waiting_for_user');
  ok(afterExpiry);
  proveTool(t, 'ainsep.browser_handoff', 'browser add-on');
});

test('AINSEP read-only routing follows companion annotations', { timeout: 35_000 }, async t => {
  const run = await lane(t);
  const [extract, tabs, extracted, listed, blocked, ...authoredExamples] = await run([
    describe('browser_extract'), describe('browser_list_tabs'),
    use(true, 'browser_extract', { tabId: 27, fields: [{ name: 'title', kind: 'title' }] }),
    use(true, 'browser_list_tabs', {}),
    use(true, 'browser_open', { url: 'https://example.invalid/must-not-call' }),
    ...['browser_open', 'browser_snapshot', 'browser_extract', 'browser_upload', 'browser_screenshot'].map(describe),
  ]);
  const catalog = JSON.parse(await readFile(fixture('descriptors.json'), 'utf8')).chrome;
  for (const [result, name] of [[extract, 'browser_extract'], [tabs, 'browser_list_tabs']]) {
    const companion = catalog.find(tool => tool.name === name);
    assert.equal(companion.annotations.readOnlyHint, true);
    assert.deepEqual(data(result).inputSchema, companion.inputSchema);
  }
  assert.deepEqual([data(extract).readOnly, data(tabs).readOnly], [true, true],
    'browser_extract and browser_list_tabs lose the companion readOnly annotation');
  ok(extracted);
  ok(listed);
  assert.equal(blocked.isError, true);
  for (const result of authoredExamples) {
    const contract = data(result);
    assert.ok(!result.isError && !contract.unavailableReason && contract.inputExample, JSON.stringify(contract));
    // Jini 0.7.12 may generate a missing example, so only the authored notes prove ainsep-tools.ts re-attaches them.
    assert.match(contract.usageNotes ?? '', /current shared tab/, JSON.stringify(contract));
  }
  assert.deepEqual(data(authoredExamples[0]).inputExample, { url: 'https://example.org/' });
});

test('AINSEP catalog follows Firefox selections and tool-list notifications', { timeout: 45_000 }, async t => {
  const run = await lane(t);
  const [before, selected, record, upload, firefoxOnly, staleCall, switched, chromeRecord,
    snapshot, notifiedRecord, notifiedUpload, hits] = await run([
    describe('browser_record'),
    use(false, 'select_browser', { browser: 'firefox', profile: 'platform-check' }),
    describe('browser_record'), describe('browser_upload'),
    use(true, 'browser_firefox_fixture', {}), ['use-described', { from: 0, args: { tabId: 27, action: 'start' } }],
    use(false, 'switch_browser', { browser: 'chrome', profile: 'platform-check' }), describe('browser_record'),
    use(true, 'browser_snapshot', { tabId: 28 }), describe('browser_record'), describe('browser_upload'),
    ['search_tools', { query: 'browser_record' }],
  ]);
  ok(before);
  ok(selected);
  const chromeOnly = result => Object.hasOwn(data(result).inputSchema.properties, 'screenshot');
  assert.deepEqual({ recordStillDescribed: !record.isError, chromeOnlyUploadArg: chromeOnly(upload) },
    { recordStillDescribed: false, chromeOnlyUploadArg: false },
    'Jini still describes Chrome tools and schemas after a successful switch to Firefox');
  ok(firefoxOnly);
  assert.equal(staleCall.isError, true);
  ok(switched);
  ok(chromeRecord);
  ok(snapshot);
  assert.equal(notifiedRecord.isError, true);
  assert.equal(chromeOnly(notifiedUpload), false);
  ok(hits);
  // The no-match response puts guidance in structuredContent, and ranked hits in its first text block.
  const ranked = JSON.parse(hits.content[0].text);
  assert.ok(Array.isArray(ranked));
  assert.ok(!ranked.some(hit => hit.id === 'ainsep.browser_record'));
  const [fresh] = await run([describe('browser_record')], 'codex');
  ok(fresh);
  proveTool(t, 'ainsep.select_browser', 'browser add-on');
  proveTool(t, 'ainsep.switch_browser', 'browser add-on');
});

test('AINSEP search finds browser tools with everyday words', { timeout: 35_000 }, async t => {
  const run = await lane(t);
  const queries = ['google', 'web search', 'open the link', 'screenshot tab'];
  const results = await run(queries.map(query => ['search_tools', { query }]));
  const missing = queries.filter((_, i) => !data(results[i]).some(hit =>
    hit.id === 'ainsep.' + (i === 3 ? 'browser_snapshot' : 'browser_open')));
  assert.deepEqual(missing, [], 'Common searches did not find the expected browser tool');
  // Jini 0.7.12 bounds search previews, so a search must come back inline rather than as a saved-result pointer.
  const sizes = results.map(result => result.content.reduce((n, block) => n + (block.text?.length ?? 0), 0));
  t.diagnostic('search_tools sizes: ' + sizes.join(', '));
  assert.deepEqual(results.map((result, i) => !!result.paged || sizes[i] >= 12_000), queries.map(() => false), 'A search result was paged or reached 12,000 chars');
});

test('AINSEP drives extraction, staging and capture on a network-disabled fixture tab', { timeout: 90_000 }, async t => {
  const run = await lane(t, { media: true });
  const replies = await run([
    use(true, 'list_connected_browsers', {}),
    use(true, 'browser_extract', { tabId: 27, fields: [{ name: 'heading', kind: 'title' }] }),
    use(false, 'browser_record', { tabId: 27, action: 'start' }),
    use(false, 'browser_upload', { tabId: 27, ref: '00000000-0000-4000-8000-000000000001:1',
      fileIds: ['00000000-0000-4000-8000-000000000002'] }),
    use(true, 'browser_screenshot', { tabId: 27 }),
    use(false, 'browser_record', { tabId: 27, action: 'stop' }),
  ]);
  replies.forEach(ok);
  const [connected, extracted, started, uploaded, image, stopped] = replies.map(data);
  assert.equal(connected.selected, 'chrome');
  assert.deepEqual(connected.browsers.map(row => row.browser), ['chrome', 'firefox']);
  assert.deepEqual(extracted, { heading: 'Attachment lab' });
  assert.deepEqual(uploaded, { name: 'fixture.txt', content: 'local attachment' });
  assert.deepEqual(image, { magic: '89504e470d0a1a0a', width: 320, height: 200 });
  assert.ok(started.recordingId && stopped.recordingId === started.recordingId);
  assert.ok(stopped.frames > 0, 'Recording must contain a frame from the shared fixture tab');
  for (const name of ['list_connected_browsers', 'browser_extract', 'browser_upload', 'browser_screenshot', 'browser_record']) {
    proveTool(t, 'ainsep.' + name, 'browser add-on');
  }
});
