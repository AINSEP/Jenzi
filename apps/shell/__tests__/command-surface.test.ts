import { expect, test } from 'vitest';
import { createMcpHttpHandler, META_TOOLS } from '@jini-ai/mcp';
import { assertCommandSurface, createCommandSurfaceFixture } from '@jini-ai/mcp/testing';
import { bindCommands } from '../server/commands.ts';

test('hosted command adapter conforms with trusted caller context and exact dispatch counts', async () => {
  const fixture = createCommandSurfaceFixture({ context: { runId: 'fixture' } });
  if (!Array.isArray(fixture.host.commands)) throw new Error('Expected the fixture command array');
  const surface = bindCommands(fixture.host.commands.map(command => 'input' in command ? {
    ...command, inputSchema: command.input, inputExample: command.example,
  } : command), fixture.host);
  await assertCommandSurface(surface, { fixture });
  expect(surface.providerTools.map(({ id }) => id).sort()).toEqual(Object.values(META_TOOLS).sort());
});

test('an admission change hides a command without rebuilding the hosted roster', async () => {
  let granted = true;
  const surface = bindCommands([{ id: 'fixture.read', readOnly: true, inputSchema: { type: 'object' } }], {
    admit: () => granted,
    dispatch: () => { throw new Error('Revoked command reached dispatch'); },
  });
  const describe = { name: META_TOOLS.describe, input: { id: 'fixture.read' } };
  expect(JSON.parse((await surface.executeTool(describe)).content as string).callAs).toBe('gateway');
  granted = false;
  expect((await surface.executeTool(describe)).isError).toBe(true);
  expect((await surface.executeTool({ name: META_TOOLS.executeReadonly, input: { toolId: 'fixture.read', input: {} } })).isError).toBe(true);
  await assertCommandSurface(surface);
});

test('host-only and authenticated-frontend descriptors stay outside model discovery', async () => {
  const surface = bindCommands([
    { id: 'terminal.create', description: 'Open a terminal', metadata: { callerScope: 'host-only' } },
    { id: 'daemon.db.inspect', description: 'Inspect the DB', metadata: { callerScope: 'host-only' } },
    { id: 'frontend.only', description: 'UI-only command', metadata: { callerScope: 'authenticated-frontend' } },
  ], { dispatch: () => { throw new Error('Host-only tool reached dispatch'); } });
  for (const id of ['terminal.create', 'daemon.db.inspect', 'frontend.only']) {
    const result = await surface.executeTool({ name: META_TOOLS.describe, input: { id } });
    expect(result.isError, id).toBe(true);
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
