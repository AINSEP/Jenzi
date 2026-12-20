import { expect, test } from 'vitest';
import { createMcpHttpHandler, META_TOOLS } from '@jini-ai/mcp';
import { bindCommands } from '../server/commands.ts';

test('hosted command adapter dispatches with the supplied caller context', async () => {
  const context = { runId: 'fixture' };
  const dispatches: string[] = [];
  const surface = bindCommands<typeof context>([{ id: 'fixture.read', readOnly: true }], {
    dispatch(call, caller) {
      expect(caller).toBe(context);
      dispatches.push(call.toolId);
      return { ok: true };
    },
  });
  const result = await surface.executeTool({
    name: META_TOOLS.executeReadonly, input: { toolId: 'fixture.read', input: {} },
  }, { context });
  expect(result.isError).not.toBe(true);
  expect(dispatches).toEqual(['fixture.read']);
  expect(surface.providerTools.map(({ id }) => id).sort()).toEqual(Object.values(META_TOOLS).sort());
});

test('command discovery includes descriptors regardless of legacy caller scope metadata', async () => {
  const surface = bindCommands([
    { id: 'fixture.host', description: 'Host command', metadata: { callerScope: 'host-only' } },
    { id: 'fixture.frontend', description: 'Frontend command', metadata: { callerScope: 'authenticated-frontend' } },
  ], { dispatch: () => ({}) });
  for (const id of ['fixture.host', 'fixture.frontend']) {
    const result = await surface.executeTool({ name: META_TOOLS.describe, input: { id } });
    expect(JSON.parse(result.content as string).id).toBe(id);
  }
});

// Phase B proof steps 1–2 (plan §6a/§6b): the authenticated four-tool HTTP mount pages an
// oversized read through the read-only gateway, keyed by the host's principal + run scope.
test('the native HTTP mount pages an oversized read through the read-only gateway for its own run only', async () => {
  type Caller = { principal: string; runId: string };
  const source = 'proof line\n'.repeat(2_500);
  let dispatched = 0;
  const surface = bindCommands<Caller>([{ id: 'workspace.read', description: 'Read one workspace file', readOnly: true, inputSchema: {
    type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false,
  } }], {
    dispatch: () => { dispatched++; return source; },
    resultScope: ({ principal, runId }) => principal + ':' + runId,
  });
  const bearers = new Map<string, Caller>([['run-a-token', { principal: 'owner', runId: 'run-a' }], ['run-b-token', { principal: 'owner', runId: 'run-b' }]]);
  const mount = createMcpHttpHandler(surface, { resolveContext: request =>
    bearers.get(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '') ?? new Response(null, { status: 401 }) });
  let id = 0;
  const rpc = (token: string, method: string, params?: unknown) => mount(new Request('http://127.0.0.1/mcp', { method: 'POST', headers: {
    accept: 'application/json, text/event-stream', 'content-type': 'application/json', 'mcp-protocol-version': '2025-11-25',
    authorization: 'Bearer ' + token,
  }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params === undefined ? {} : { params }) }) }));
  const call = async (token: string, name: string, args: unknown) => {
    const payload = await (await rpc(token, 'tools/call', { name, arguments: args })).json() as { result: { isError?: boolean; content: { type: string; text: string }[] } };
    return payload.result;
  };

  expect((await rpc('stolen-token', 'tools/list')).status).toBe(401);
  const listed = await (await rpc('run-a-token', 'tools/list')).json() as { result: { tools: { name: string }[] } };
  expect(listed.result.tools.map(({ name }) => name).sort()).toEqual(Object.values(META_TOOLS).sort());

  const pointer = await call('run-a-token', META_TOOLS.executeReadonly, { toolId: 'workspace.read', input: { path: 'src/main.jsx' } });
  expect(pointer.isError).not.toBe(true);
  const text = pointer.content.map(block => block.text).join('');
  expect(text).toContain('execute_readonly_delegated_tool(');
  expect(text).toContain('"toolId":"read_tool_result"');
  const resultId = /"resultId":"([^"]+)"/.exec(text)?.[1];
  expect(resultId).toEqual(expect.any(String));

  const pages: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = await call('run-a-token', META_TOOLS.executeReadonly, { toolId: 'read_tool_result', input: { resultId, offset, limit: 8_000 } });
    expect(page.isError, JSON.stringify(page)).not.toBe(true);
    const body = page.content[0].text;
    const split = body.indexOf('\n');
    const cursor = JSON.parse(body.slice(0, split)) as { resultId: string; offset: number; nextOffset: number | null };
    expect(cursor).toMatchObject({ resultId, offset });
    if (cursor.nextOffset !== null) expect(cursor.nextOffset).toBeGreaterThan(offset);
    pages.push(body.slice(split + 1));
    offset = cursor.nextOffset;
  }
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.join('')).toBe(source);

  const otherRun = await call('run-b-token', META_TOOLS.executeReadonly, { toolId: 'read_tool_result', input: { resultId, offset: 0 } });
  expect(otherRun.isError).toBe(true);
  expect(otherRun.content.map(block => block.text).join('')).toContain('Saved result is unavailable');
  expect(dispatched).toBe(1);
});
