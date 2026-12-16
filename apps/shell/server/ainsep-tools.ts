import { ToolInputError, type ToolDescriptor, type ToolRegistration } from '@jini-ai/core';
import { defaultFederationMessages, type McpSessionPort, type RemoteToolDescriptor, type RemoteToolResult } from '@jini-ai/mcp/federation';
import { connectMcpStdioSession, spawnMcpStdioChannel } from '@jini-ai/mcp/federation/stdio';
import { createSearchEnricher } from '@jini-ai/core/tool-catalog-memory';
import { buildToolCatalogQuery, createMemoryCatalogStoreFactory } from '@jini-ai/registry/tool-catalog-builder';
import { ainsepInstall, discoverAinsep } from './ainsep-discovery.mjs';
import { whileToolRuns } from './turn-limit.ts';

type Companion = NonNullable<Awaited<ReturnType<typeof discoverAinsep>>>;
const discoveryTimeoutMs = 5_000;
const toolTimeoutMs = 150_000;
const handoffWaitMs = 120_000; // Leave headroom for Jenzi's three-minute turn inactivity watchdog.
export const releaseRead = (id: unknown) => id === 'store.fixture_status' || id === 'secrets.list';
export const browserNamespace = 'ainsep.';
export const browserGate = { read: 'jenzi.bridge_read', action: 'jenzi.bridge_action' } as const;
export const isBrowserGate = (id: unknown) => id === browserGate.read || id === browserGate.action;
export const browserObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

async function withDiscoveryDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('AINSEP did not respond to tool discovery.')), discoveryTimeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

async function connect(spec: Companion, onListChanged?: () => void) {
  const messages = defaultFederationMessages;
  const channel = spawnMcpStdioChannel({ ...spec, env: {}, launchEnv: {}, messages });
  let captureRequestId: ((id: number) => void) | undefined;
  if (onListChanged) channel.onMessage({ listener: ({ message }) => {
    try {
      const frame = JSON.parse(message);
      if (frame?.jsonrpc === '2.0' && frame.id === undefined && frame.method === 'notifications/tools/list_changed') onListChanged();
    } catch { /* MCP ignores non-protocol output. */ }
  } });
  let client: McpSessionPort;
  try {
    client = await withDiscoveryDeadline(connectMcpStdioSession({
      channel: { ...channel, send: ({ message }) => {
        if (captureRequestId) {
          const frame = JSON.parse(message);
          if (frame.method === 'tools/call' && typeof frame.id === 'number') captureRequestId(frame.id);
        }
        channel.send({ message });
      } },
      // The adapter has one session-wide ceiling. Individual calls below carry
      // their descriptor's deadline, and discovery keeps its shorter budget.
      requestTimeoutMs: toolTimeoutMs + discoveryTimeoutMs,
      clientInfo: { name: 'Jenzi', version: '1' }, messages,
    }));
  } catch (error) {
    channel.close({});
    throw error;
  }
  return {
    listTools: () => withDiscoveryDeadline(client.listTools()),
    close: () => client.close({}),
    async call(name: string, input: Record<string, unknown>, signal: AbortSignal, timeoutMs: number) {
      const handoffWait = name === 'browser_handoff' && input.action === 'wait';
      const deadline = AbortSignal.timeout(handoffWait ? handoffWaitMs : timeoutMs);
      const callSignal = AbortSignal.any([deadline, signal]);
      callSignal.throwIfAborted();
      let requestId: number | undefined;
      // Jini sends the request before callTool's first await. Capture only this
      // call's id so expiry can also cancel the companion's pending waiter.
      captureRequestId = id => { requestId = id; };
      let pending: Promise<RemoteToolResult>;
      try { pending = client.callTool({ name, arguments: input }, { signal: callSignal }); }
      finally { captureRequestId = undefined; }
      const cancel = () => {
        if (requestId === undefined) return;
        try { channel.send({ message: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }) }); }
        catch { /* An exited companion has already dropped the request. */ }
      };
      callSignal.addEventListener('abort', cancel, { once: true });
      try {
        return await pending;
      } catch (error) {
        if (deadline.aborted && !signal.aborted) {
          if (handoffWait) return {
            content: [{ type: 'text', text: 'Still waiting for you to finish in the browser and click Continue.' }],
            structuredContent: { status: 'waiting_for_user', tabId: input.tabId },
          };
          throw new ToolInputError({ message: 'The browser tool did not finish before its deadline.' });
        }
        throw error;
      } finally { callSignal.removeEventListener('abort', cancel); }
    },
  };
}

const keywords: Readonly<Record<string, string>> = {
  browser_open: 'google search the web web search website url open the link tab page',
  browser_snapshot: 'website url link tab page screenshot inspect read',
  browser_screenshot: 'screenshot picture capture website tab page',
};

// AINSEP supplies the live schemas; these examples illustrate shapes, never live tab or file IDs.
const browserExamples: Readonly<Record<string, NonNullable<ToolDescriptor['inputExample']>>> = {
  browser_open: { url: 'https://example.org/' },
  browser_snapshot: { tabId: 27 },
  browser_screenshot: { tabId: 27 },
  browser_extract: { tabId: 27, fields: [{ name: 'pageTitle', kind: 'title' }] },
  browser_upload: { tabId: 27, ref: '00000000-0000-4000-8000-000000000001:1', fileIds: ['00000000-0000-4000-8000-000000000002'] },
};

function descriptors(tools: RemoteToolDescriptor[]): ToolDescriptor[] {
  return [...new Map(tools.filter(tool => /^[a-zA-Z0-9_-]+$/.test(tool.name)
    && browserObject(tool.inputSchema) && tool.inputSchema.type === 'object')
    .map(tool => [tool.name, {
      id: browserNamespace + tool.name, description: `AINSEP ${tool.name}. ${tool.description ?? ''}`,
      inputSchema: tool.inputSchema, readOnly: tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true,
      ...(Object.hasOwn(browserExamples, tool.name) ? { inputExample: browserExamples[tool.name],
        usageNotes: 'Use the current shared tab, snapshot reference, and attachment IDs instead of example values.' } : {}),
      timeoutMs: toolTimeoutMs,
      ...(Object.hasOwn(keywords, tool.name) ? { metadata: { search: { keywords: keywords[tool.name] } } } : {}),
    }])).values()];
}

function browserCatalog(tools: ToolDescriptor[]) {
  return buildToolCatalogQuery({
    source: { list: () => tools }, classifier: { classify: () => 'jenzi' },
    enricher: createSearchEnricher({ marker: 'Search keywords:', keywords: {}, questions: {} }),
    storeFactory: createMemoryCatalogStoreFactory({}), clock: { nowMs: Date.now },
  }, { includeDoc2query: false });
}

export async function loadAinsepTools() {
  const spec = await discoverAinsep();
  if (!spec) return { tools: [], guidance: `If the user asks to browse and AINSEP is unavailable, explain how to install it and restart Jenzi. ${ainsepInstall}` };
  const catalog = await connect(spec);
  try {
    return {
      tools: descriptors(await catalog.listTools()),
      guidance: 'For browser work, use search_tools to find AINSEP browser tools (for example browser_open). Use browser_handoff when the user must log in or type something sensitive. Respect requests to work offline or not use the browser. Ask first before posting, sending, buying or deleting.',
    };
  } finally { await catalog.close(); }
}

export function ainsepRun(initial: ToolDescriptor[], reportRefreshError: (error: unknown) => void,
  mode: 'general' | 'protected-release' = 'general') {
  const protectedRelease = mode === 'protected-release';
  if (protectedRelease) initial = [];
  let session: ReturnType<typeof connect> | undefined;
  let closed = false;
  let dirty = false;
  let refreshWork: Promise<void> | undefined;
  let current = new Map(initial.map(tool => [tool.id, tool]));
  let catalog = browserCatalog(initial);

  function refresh() {
    dirty = true;
    refreshWork ??= Promise.resolve().then(async () => {
      while (dirty && !closed) {
        dirty = false;
        try {
          if (!session) return;
          const tools = descriptors(await (await session).listTools());
          current = new Map(tools.map(tool => [tool.id, tool]));
          catalog = browserCatalog(tools);
        } catch (error) {
          // Do not keep advertising capabilities from the previous browser.
          current.clear();
          catalog = browserCatalog([]);
          if (!closed) reportRefreshError(error);
        }
      }
    }).finally(() => { refreshWork = undefined; });
    return refreshWork;
  }

  return {
    protectedRelease,
    async catalog() {
      await refreshWork;
      const { search, describe } = catalog;
      const descriptors = current;
      return { search, describe({ id }: { id: string }) {
        const row = describe({ id });
        const descriptor = descriptors.get(id);
        // The ranking index retains schemas, but not descriptor examples.
        return row && descriptor ? { ...row, inputExample: descriptor.inputExample, usageNotes: descriptor.usageNotes } : null;
      } };
    },
    async descriptor(id: string) { await refreshWork; return current.get(id); },
    async call(id: string, input: unknown, readOnly: boolean, signal: AbortSignal) {
      // Even purportedly read-only tools may wrap clicks or form submission.
      if (protectedRelease) throw new ToolInputError({ message: 'Use the owner’s release card.' });
      if (closed) throw new ToolInputError({ message: 'This browser session has ended.' });
      if (!browserObject(input)) throw new ToolInputError({ message: 'Browser tool arguments must be an object.' });
      signal.throwIfAborted();
      await refreshWork;
      const tool = current.get(id);
      if (!tool) throw new ToolInputError({ message: 'This tool is not available in the selected browser.' });
      if (readOnly && !tool.readOnly) throw new ToolInputError({ message: 'This browser tool is not read-only.' });
      session ??= (async () => {
        const spec = await discoverAinsep();
        if (!spec) throw new ToolInputError({ message: ainsepInstall });
        return connect(spec, () => { void refresh(); });
      })();
      const companion = await session;
      const name = id.slice(browserNamespace.length);
      const result = await companion.call(name, input, signal, tool.timeoutMs ?? toolTimeoutMs);
      if (!result.isError && (name === 'select_browser' || name === 'switch_browser')) await refresh();
      return result;
    },
    async close() {
      closed = true;
      if (session) await session.then(companion => companion.close(), () => {});
    },
  };
}

/** Jini freezes its run registry. These two internal entries retain its executor,
 * audit and read-only gates while the run's real browser descriptors can change. */
export function ainsepRegistrations(scopeOf: (input: { runId: string }) =>
  { ainsep?: ReturnType<typeof ainsepRun>; onToolActivity?: () => void } | null, principalId: string): ToolRegistration[] {
  return [true, false].map<ToolRegistration>(readOnly => ({
    descriptor: { id: readOnly ? browserGate.read : browserGate.action, readOnly,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, arguments: { type: 'object' } },
        required: ['id', 'arguments'], additionalProperties: false },
      inputExample: { id: readOnly ? 'ainsep.browser_snapshot' : 'ainsep.browser_open',
        arguments: browserExamples[readOnly ? 'browser_snapshot' : 'browser_open']! } },
    policy: { async authorize({ principal, run }) {
      return principal.id === principalId && scopeOf({ runId: run.id })?.ainsep ? 'allow' : 'deny';
    } },
    async handler({ run, input, signal }) {
      const scope = scopeOf({ runId: run.id });
      if (!scope?.ainsep || !browserObject(input) || typeof input.id !== 'string') {
        throw new ToolInputError({ message: 'AINSEP is unavailable in this run.' });
      }
      const { ainsep } = scope, { id, arguments: args } = input;
      return whileToolRuns(scope.onToolActivity, async () => ainsep.call(id, args, readOnly, signal));
    },
  }));
}
