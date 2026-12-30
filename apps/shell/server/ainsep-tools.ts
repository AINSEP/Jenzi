import { ToolInputError, type ToolDescriptor, type ToolRegistration } from '@jini-ai/core';
import { defaultFederationMessages, type McpSessionPort, type RemoteToolDescriptor, type RemoteToolResult } from '@jini-ai/mcp/federation';
import { connectMcpStdioSession, spawnMcpStdioChannel } from '@jini-ai/mcp/federation/stdio';
import { createSearchEnricher } from '@jini-ai/core/tool-catalog-memory';
import { buildToolCatalogQuery, createMemoryCatalogStoreFactory } from '@jini-ai/registry/tool-catalog-builder';
import { ainsepInstall, discoverAinsep } from './ainsep-discovery.mjs';
import { agentPermissionApprovals } from './composition/agent-permission-approvals.ts';
import type { AgentToolScope } from './project-tools.ts';
import { approvalReport } from './tool-approval.ts';
import { whileToolRuns } from './turn-limit.ts';

type Companion = NonNullable<Awaited<ReturnType<typeof discoverAinsep>>>;
const discoveryTimeoutMs = 5_000;
const toolTimeoutMs = 150_000;
const handoffWaitMs = 120_000; // Leave headroom for Jenzi's three-minute turn inactivity watchdog.
export const releaseRead = (id: unknown) => id === 'store.fixture_status' || id === 'secrets.list';
export const browserNamespace = 'ainsep.';
export const browserGate = { read: 'jenzi.bridge_read', action: 'jenzi.bridge_action' } as const;
export const routeBrowserCall = (tool: Pick<ToolDescriptor, 'id' | 'readOnly'>, input: unknown) => ({
  toolId: tool.readOnly ? browserGate.read : browserGate.action,
  input: { id: tool.id, arguments: input },
});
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
      id: browserNamespace + tool.name, description: `AINSEP ${tool.name}. ${tool.description ?? ''}\n` +
        `Use when: running the remote AINSEP browser companion tool ${tool.name} in a user-shared Chrome or Firefox tab during a general Jenzi run (use ainsep.browser_handoff when the user must log in or enter sensitive details).\n` +
        'Don\'t use when: checking Jenzi\'s built-in app Preview, browser console, or phone preview — use workspace.preview_status, workspace.web_logs, workspace.phone_logs, workspace.phone_control, or workspace.android_phone instead; navigating Jenzi shell pages or app tabs — use shell.open_page or apps.open instead.\n' +
        `Arguments: JSON object matching the live inputSchema advertised by AINSEP for ${tool.name}; always pass current shared tabId, snapshot ref, and attachment fileIds instead of example values.\n` +
        'Returns: RemoteToolResult from the AINSEP MCP companion (or { content: [{ type: "text", text }], structuredContent: { status: "waiting_for_user", tabId } } if browser_handoff with action "wait" reaches its 120 s wait limit).\n' +
        `Side effects: ${tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true ? 'None; read-only inspection of the shared browser tab without modifying pages or local files.' : 'Interacts with the connected browser via the AINSEP companion (ask first before posting, sending, buying, or deleting); successful select_browser or switch_browser calls refresh this run\'s available browser tools.'}\n` +
        'Fails when: the browser session is closed, arguments are not an object, the tool is unavailable in the selected browser, a read-only call targets a non-read-only tool, AINSEP is not installed, or the 150 s tool deadline expires (ToolInputError); bridged requests for an unknown or non-read-only tool fail with UNKNOWN_TOOL or TOOL_OPERATION_DENIED; or discovery times out after 5 s or the call is aborted (Error).\n' +
        'Keywords: browser tab, web page, browser companion. Example requests: "Open this link in my shared browser tab"; "Read or capture the webpage I shared in Chrome".',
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
      guidance: 'For browser work, use search_tools to find AINSEP browser tools (for example browser_open). For questions about what a linked video shows, open the video in the connected browser and inspect its frames when available. If you cannot inspect the video, say exactly what you could verify. Use browser_handoff when the user must log in or type something sensitive. Respect requests to work offline or not use the browser. Ask first before posting, sending, buying or deleting.',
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
        return row && descriptor ? { ...row, inputExample: descriptor.inputExample } : null;
      } };
    },
    async descriptors() { await refreshWork; return [...current.values()]; },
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
      const connecting = session ??= (async () => {
        const spec = await discoverAinsep();
        if (!spec) throw new ToolInputError({ message: ainsepInstall });
        return connect(spec, () => { void refresh(); });
      })();
      // A failed connection is not kept: the owner may install or start AINSEP during this run.
      const companion = await connecting.catch(error => {
        if (session === connecting) session = undefined;
        throw error;
      });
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
  { ainsep?: ReturnType<typeof ainsepRun>; onConfirm?: AgentToolScope['onConfirm']; onToolActivity?: () => void } | null,
  principalId: string): ToolRegistration[] {
  // Jini's rule for the AINSEP companion: only a step that deletes, spends, posts or sends gets the owner card.
  const cards = agentPermissionApprovals({ id: principalId }, scopeOf).personalToolApproval;
  // Jini names a clicked ref from the replies it was shown on one connection. This is the owner's one browser, so a
  // ref read in an earlier chat message is still named when a later one clicks it.
  const connection = {};
  return [true, false].map<ToolRegistration>(readOnly => ({
    descriptor: { id: readOnly ? browserGate.read : browserGate.action, readOnly,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, arguments: { type: 'object' } },
        required: ['id', 'arguments'], additionalProperties: false },
      inputExample: { id: readOnly ? 'ainsep.browser_snapshot' : 'ainsep.browser_open',
        arguments: browserExamples[readOnly ? 'browser_snapshot' : 'browser_open']! },
      description: readOnly
        ? 'Forward a read-only ainsep.* browser tool call through Jini\'s executor and read-only gate to the run\'s AINSEP companion session.\n' +
          'Use when: internally executing a read-only AINSEP browser tool (such as ainsep.browser_snapshot, ainsep.browser_screenshot, or ainsep.browser_extract) routed by Jenzi\'s AINSEP bridge during a run with an active AINSEP session.\n' +
          'Don\'t use when: running a mutating or interactive browser tool (such as ainsep.browser_open or ainsep.browser_upload) — use jenzi.bridge_action instead; calling directly over /api/delegated-tool-calls — search for and invoke the target ainsep.* tool ID instead (direct calls to jenzi.bridge_read are rejected with UNKNOWN_TOOL).\n' +
          'Arguments: id (required string: target ainsep.<tool> identifier from the run\'s live AINSEP catalog, e.g. "ainsep.browser_snapshot"); arguments (required object matching that target browser tool\'s live inputSchema).\n' +
          'Returns: RemoteToolResult returned by ainsep.call from the AINSEP MCP companion.\n' +
          'Side effects: None; enforces readOnly: true and updates run tool-activity tracking without modifying browser pages, tabs, or local files (may lazily start the local AINSEP stdio companion on first call).\n' +
          'Fails when: input, id, or arguments are invalid, the browser session is closed, id is unavailable in the selected browser, the target tool is not read-only, AINSEP is not installed, or the 150 s deadline expires (ToolInputError); direct bridged calls fail with UNKNOWN_TOOL (NOT_FOUND on /api/tools/:id); or the call is aborted (Error).\n' +
          'Keywords: browser read bridge, inspect shared tab, read browser page. Example requests: "Read the contents of my shared browser tab"; "Take a snapshot of the webpage open in Chrome".'
        : 'Forward a mutating or interactive ainsep.* browser tool call through Jini\'s executor and audit gate to the run\'s AINSEP companion session.\n' +
          'Use when: internally executing a non-read-only AINSEP browser tool (such as ainsep.browser_open, ainsep.browser_handoff, or ainsep.browser_upload) routed by Jenzi\'s AINSEP bridge during a run with an active AINSEP session.\n' +
          'Don\'t use when: running a strictly read-only browser inspection tool — use jenzi.bridge_read instead; calling directly over /api/delegated-tool-calls — search for and invoke the target ainsep.* tool ID instead (direct calls to jenzi.bridge_action are rejected with UNKNOWN_TOOL).\n' +
          'Arguments: id (required string: target ainsep.<tool> identifier from the run\'s live AINSEP catalog, e.g. "ainsep.browser_open"); arguments (required object matching that target browser tool\'s live inputSchema).\n' +
          'Returns: RemoteToolResult returned by ainsep.call from the AINSEP MCP companion (or { content: [{ type: "text", text }], structuredContent: { status: "waiting_for_user", tabId } } if browser_handoff with action "wait" reaches its 120 s wait limit).\n' +
          'Side effects: Runs the requested browser action in the connected Chrome/Firefox session via the local AINSEP stdio companion (lazily started on first call), asks the owner on an approval card before a step that deletes, spends, posts or sends, refreshes the run\'s browser tool list after a successful select_browser or switch_browser, and updates run tool-activity tracking; does not modify Jenzi app source files.\n' +
          'Fails when: input, id, or arguments are invalid, the browser session is closed, id is unavailable in the selected browser, AINSEP is not installed, or the 150 s deadline expires (ToolInputError); direct bridged calls fail with UNKNOWN_TOOL (NOT_FOUND on /api/tools/:id); or the call is aborted (Error).\n' +
          'Keywords: browser action bridge, open webpage, control shared browser. Example requests: "Open this link in my shared Chrome browser"; "Interact with the page I shared in my browser".',
      metadata: { search: readOnly
        ? { keywords: 'browser read bridge inspect shared tab read browser page',
          queries: ['Read the contents of my shared browser tab', 'Take a snapshot of the webpage open in Chrome'] }
        : { keywords: 'browser action bridge open webpage control shared browser',
          queries: ['Open this link in my shared Chrome browser', 'Interact with the page I shared in my browser'] } } },
    policy: { async authorize({ principal, run }) {
      return principal.id === principalId && scopeOf({ runId: run.id })?.ainsep ? 'allow' : 'deny';
    } },
    async handler({ run, input, signal }, options) {
      const scope = scopeOf({ runId: run.id });
      if (!scope?.ainsep || !browserObject(input) || typeof input.id !== 'string') {
        throw new ToolInputError({ message: 'AINSEP is unavailable in this run.' });
      }
      const { ainsep } = scope, { id, arguments: args } = input;
      return whileToolRuns(scope.onToolActivity, async () => {
        // The companion's read-only annotation does not authorize a protected action.
        const reported = { connection, serverName: 'ainsep', toolName: id.slice(browserNamespace.length) };
        if (browserObject(args)) {
          const answer = await approvalReport.run(options?.onApprovalStateChange, () => cards.approve({
            ...reported, callId: run.id, input: args,
            annotations: { readOnlyHint: readOnly },
          }, { conversationId: run.id, principalId, turnId: run.id, signal }));
          if (!answer.approved) throw new ToolInputError({ message: answer.reason });
          signal.throwIfAborted();
        }
        const result = await ainsep.call(id, args, readOnly, signal);
        if (browserObject(args)) cards.observeResult?.({ ...reported, input: args }, result);
        return result;
      });
    },
  }));
}
