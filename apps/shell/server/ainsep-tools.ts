import { ToolInputError, type ToolRegistration } from '@jini-ai/core';
import { defaultFederationMessages, type McpSessionPort } from '@jini-ai/mcp/federation';
import { connectMcpStdioSession, spawnMcpStdioChannel } from '@jini-ai/mcp/federation/stdio';
import { ainsepInstall, discoverAinsep } from './ainsep-discovery.mjs';

type Companion = NonNullable<Awaited<ReturnType<typeof discoverAinsep>>>;

function connect(spec: Companion) {
  const messages = defaultFederationMessages;
  return connectMcpStdioSession({
    channel: spawnMcpStdioChannel({ ...spec, env: {}, launchEnv: {}, messages }),
    requestTimeoutMs: 5_000,
    clientInfo: { name: 'Jenzi', version: '1' }, messages,
  });
}

const readOnly = new Set(['list_connected_browsers', 'browser_snapshot', 'browser_screenshot']);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export async function loadAinsepTools() {
  const spec = await discoverAinsep();
  if (!spec) return { tools: [], guidance: `If the user asks to browse and AINSEP is unavailable, explain how to install it and restart Jenzi. ${ainsepInstall}` };
  const catalog = await connect(spec);
  try {
    // Fetch descriptors without making a browser call. Jini's registry is fixed for
    // this host. Each run gets its own lazy session so browser selection is not shared.
    const tools = new Map((await catalog.listTools())
      .filter(tool => /^[a-zA-Z0-9_-]+$/.test(tool.name) && object(tool.inputSchema) && tool.inputSchema.type === 'object')
      .map(tool => [tool.name, tool]));
    return {
      tools: [...tools.values()],
      guidance: 'For browser work, use search_tools to find AINSEP browser tools (for example browser_open). Use browser_handoff when the user must log in or type something sensitive. Respect requests to work offline or not use the browser. Ask first before posting, sending, buying or deleting.',
    };
  } finally { await catalog.close({}); }
}

export function ainsepRun() {
  let session: Promise<McpSessionPort> | undefined;
  let closed = false;
  return {
    async call(name: string, input: unknown, signal: AbortSignal) {
      if (closed) throw new ToolInputError({ message: 'This browser session has ended.' });
      if (!object(input)) throw new ToolInputError({ message: 'Browser tool arguments must be an object.' });
      signal.throwIfAborted();
      session ??= (async () => {
        const spec = await discoverAinsep();
        if (!spec) throw new ToolInputError({ message: ainsepInstall });
        return connect(spec);
      })();
      const companion = await session;
      signal.throwIfAborted();
      return companion.callTool({ name, arguments: input }, { signal });
    },
    async close() {
      closed = true;
      if (session) await session.then(companion => companion.close({}), () => {});
    },
  };
}

export function ainsepRegistrations(tools: Awaited<ReturnType<typeof loadAinsepTools>>['tools'],
  scopeOf: (input: { runId: string }) => { ainsep?: ReturnType<typeof ainsepRun>; onToolActivity?: () => void } | null,
  principalId: string): ToolRegistration[] {
  return tools.map(tool => ({
    descriptor: { id: 'ainsep.' + tool.name, description: `AINSEP ${tool.name}. ${tool.description ?? ''}`,
      inputSchema: tool.inputSchema, readOnly: readOnly.has(tool.name) && tool.annotations?.readOnlyHint !== false && !tool.annotations?.destructiveHint,
      timeoutMs: 150_000 },
    policy: { async authorize({ principal, run }) {
      return principal.id === principalId && scopeOf({ runId: run.id })?.ainsep ? 'allow' : 'deny';
    } },
    async handler({ run, input, signal }) {
      const scope = scopeOf({ runId: run.id });
      if (!scope?.ainsep) throw new ToolInputError({ message: 'AINSEP is unavailable in this run.' });
      scope.onToolActivity?.();
      return scope.ainsep.call(tool.name, input, signal);
    },
  }));
}
