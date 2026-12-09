# Jini 0.7.11 authenticated paging probe (Phase B proof only)

From `apps/shell`, run with the workspace environment and `HOME=/workspace/cloud-home node --input-type=module`. Paste the following into stdin. It uses synthetic caller state and Fetch requests in-process, with no credentials or running server.

```js
import assert from 'node:assert/strict';
import { assembleRunToolHost, createCommandSurface, createMcpHttpHandler, META_TOOLS } from '@jini-ai/mcp';
const payload = 'x'.repeat(64 * 1024);
const caller = { runId: 'fixture-run' };
const surface = createCommandSurface({
  commands: [{ id: 'fixture.large', description: 'Read an oversized result', input: { type: 'object' }, readOnly: true }],
  admit: ({ context }) => context === caller,
  dispatch: (_, context) => { assert.equal(context, caller); return payload; },
});
const handle = createMcpHttpHandler(surface, {
  resolveContext: request => request.headers.get('authorization') === 'Bearer fixture-only'
    ? caller : new Response(null, { status: 401 }),
});
const send = (method, params, auth = true) => handle(new Request('http://localhost/mcp', {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    ...(auth ? { authorization: 'Bearer fixture-only' } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
}));
const read = async (toolId, input) => (await (await send('tools/call', {
  name: META_TOOLS.executeReadonly, arguments: { toolId, input },
})).json()).result;
assert.equal((await send('tools/list', {}, false)).status, 401);
const list = (await (await send('tools/list', {})).json()).result.tools;
assert.deepEqual(list.map(({ name }) => name).sort(), Object.values(META_TOOLS).sort());
assert.equal((await read('fixture.large', {})).content[0].text, payload);
const page = await read('read_tool_result', { resultId: 'fixture', offset: 0 });
assert.equal(page.isError, true);
assert.match(page.content[0].text, /unavailable|unknown/i);
const stock = await assembleRunToolHost({ runId: caller.runId, resolveBaseUrl: () => 'http://127.0.0.1:9' });
assert.equal(stock.options.resultPaging, true);
console.log('401 unauthenticated; four tools; 65,536 bytes inline; delegated page unavailable; stock resultPaging=true.');
```

On 0.7.11 all assertions passed. Since there is no cursor to follow and the gateway rejects the page command, this mount does not preserve native paging as a delegated command.
