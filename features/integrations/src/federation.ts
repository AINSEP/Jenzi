import { ToolInputError, type ToolRegistry } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { ToolAccessLoweringError } from '@jini-ai/core/tool-access-change';
import {
  attachFederatedMcpTools, connectMcpHttpSession, createFederationReloadCoordinator, createFederationRuntime,
  createFetchMcpHttpExchange, createMcpRosterChangeBus, defaultFederationMessages, readFrozenFederationToolNames,
  type FederationDeps, type McpSessionPort,
} from '@jini-ai/mcp/federation';
import { createServerAdmissionsReader } from '@jini-ai/mcp/federation/external-mcp-admissions';
import { createExternalMcpProbe } from '@jini-ai/mcp/federation/external-mcp-probe';
import { createHostedMcpConnectionGate, toResolvedFederatedConnections, type ExternalMcpProbeSessionFactory } from '@jini-ai/mcp/federation/hosted';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { integrationsClock, integrationsWorkspaceId, type openIntegrationsStore } from './store.ts';

type Store = ReturnType<typeof openIntegrationsStore>;
const settings = '/addons/integrations';
const messages = defaultFederationMessages;
const authError = () => new ToolInputError({ message: 'This integration requires sign-in and cannot run in this version.' });

// Tovu's pinned outbound policy, connected to Jini's fetch projection and MCP exchange.
function guardedSession(testOrigin?: string): ExternalMcpProbeSessionFactory {
  const makeClient = (devHostAllowlist: string[]) => createHttpClient({
    ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/0.1.0',
    policy: { allowedSchemes: ['https', 'http'], denyPrivateAddresses: true, devHostAllowlist,
      maxRedirects: 0, connectTimeoutMs: 5000, maxResponseBytes: 4 * 1024 * 1024, maxDecompressedBytes: 4 * 1024 * 1024 },
  });
  if (testOrigin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(testOrigin)) throw new Error('Invalid MCP test origin.');
  const production = makeClient([]);
  const fixture = testOrigin ? makeClient(['127.0.0.1']) : undefined;
  return ({ spec, requestTimeoutMs }) => {
    const exchange = createFetchMcpHttpExchange({ fetch: async (input, init) => {
      if (typeof input !== 'string' || (init?.method !== 'POST' && init?.method !== 'DELETE') ||
          (init.body != null && typeof init.body !== 'string')) throw new Error('Unsupported MCP request.');
      const client = fixture && new URL(input).origin === testOrigin ? fixture : production;
      return guardedFetch({ client, url: input, timeoutMs: requestTimeoutMs }, {
        method: init.method, headers: init.headers, body: init.body ?? undefined,
        signal: init.signal ?? undefined, totalDeadlineMs: requestTimeoutMs, redirect: 'error',
      });
    } });
    return connectMcpHttpSession({ exchange, spec, requestTimeoutMs, messages, clientInfo: { name: 'Jenzi', version: '0.1.0' },
      bearerToken: () => undefined });
  };
}

/** Tovu's extension runtime and roster bus, scoped to this local shell/profile. */
export function bindMcpFederation({ registry, store, ownerId, reporter, testOrigin, after, onAdmitted, confirmCall }: {
  registry: ToolRegistry; store: Store; ownerId: string; reporter: ErrorReporter; testOrigin?: string;
  after: Promise<void>; onAdmitted?: () => void; confirmCall?: FederationDeps['confirmCall'];
}) {
  const session = guardedSession(testOrigin);
  // Third-party URLs and response bodies are not needed to diagnose a host error.
  const reportFailure = ({ error }: { error: unknown }) => {
    reporter.record({
      error: new Error('External MCP federation failed.', { cause: error instanceof Error ? error.name : undefined }),
      step: 'Refresh integrations', operation: 'jenzi.integrations',
    });
  };
  const logger = { info() {}, warn(_: unknown, options?: { error?: unknown }) {
    if (options?.error) reportFailure({ error: options.error });
  } };
  const bus = createMcpRosterChangeBus({ createLoweringError: () => new ToolAccessLoweringError() }, { onRefreshFailure: reportFailure });
  const workspaceId = integrationsWorkspaceId;
  const gate = createHostedMcpConnectionGate({ workspaceId, repo: store.repo, isPluginEnabled: async () => false,
    reauthRequired: authError,
    revoked: () => new ToolInputError({ message: 'This integration or its tool access changed. Nothing was sent. Do not retry.' }),
    recovery: { accessHint: () => 'Review allowed tools in Add-ons → Integrations.', pluginOff: () => 'This integration is not enabled.' },
    logUnreadableRow: reportFailure,
  });
  const deps: FederationDeps = {
    messages, errorCode: 'EXTERNAL_MCP', scope: workspaceId,
    permissionGate: async ({ context }) => {
      if (context.principal.id !== ownerId) throw new ToolInputError({ message: 'Integration access not allowed.' });
    },
    assertConnectionUsable: ({ connectionId, call }) => gate(connectionId, call),
    ...(confirmCall ? { confirmCall } : {}),
  };
  let configFailures: Array<{ connectionId: string; reason: string }> = [];
  const resolveConnections = async () => {
    const loaded = await store.configs();
    configFailures = loaded.failures.map(({ serverId, reason }) => ({ connectionId: serverId, reason }));
    return toResolvedFederatedConnections({ configs: loaded.configs });
  };
  const sessions = new Set<McpSessionPort>();
  let closed = false;
  const connect: Parameters<typeof attachFederatedMcpTools>[0]['connect'] = ({ connection }) => {
    if (closed || !('url' in connection.launch)) throw new Error('External MCP requires remote HTTP.');
    return session({ spec: connection.launch, requestTimeoutMs: connection.config.callTimeoutMs });
  };
  const attach: typeof attachFederatedMcpTools = async (required, options) => {
    const attached = await attachFederatedMcpTools(required, options);
    for (const open of attached.sessions) sessions.add(open);
    return attached;
  };
  const federation = createFederationRuntime({
    logger, messages, resolveConnections, resolvePresetConnections: () => [],
    boot: ({ extraConnections }) => attach({ registry, deps, connect }, { connections: [], extraConnections }),
    createReloadCoordinator({ resolveConnections, initiallyAdmitted, initiallyAwaitingGrants }) {
      const coordinator = createFederationReloadCoordinator({
        initiallyAdmitted, coordDeps: { registry, deps, connect, resolveConnections, attach },
      }, { initiallyAwaitingGrants });
      return { reload: () => coordinator.reload({}) };
    },
  }, { after, onAdmitted });
  let boot: Promise<void> | undefined;
  const start = () => boot ??= federation.start();
  let refresh: Promise<unknown> | undefined;
  bus.on({ key: 'jenzi', listener: () => {
    if (!closed) return refresh = start().then(() => federation.reload());
  } });
  async function awaitFederation({ timeoutMs }: { timeoutMs: number }) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return { settled: await Promise.race([
        (refresh ?? start()).then(() => true),
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
      ]) };
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }
  const readAdmissions = createServerAdmissionsReader({ reportReadFailure: reportFailure });
  const probeSaved = createExternalMcpProbe({
    host: {
      readEnabledConfigs: store.configs, connectHttpSession: input => session(input),
      reauthRequired: () => ({ code: 'MCP_AUTH_REJECTED', settingsLink: settings }),
      reauthResponseText: () => authError().message, settingsDeepLink: () => settings,
      reauthCode: 'MCP_AUTH_REJECTED',
      connectFailureText: ({ id }) => ({ auth: 'The server requires sign-in.', timeout: 'The server did not respond in time.',
        unreachable: 'Could not reach the MCP server.' })[id],
    },
  });
  return {
    notify: bus.notify,
    knownToolNames: ({ serverId, admissionRevision }: { serverId: string; admissionRevision: string }) =>
      readFrozenFederationToolNames({ registry, connectionId: serverId, origin: { kind: 'roster', admissionRevision } }),
    probe: ({ serverId }: { serverId: string }) => probeSaved({ serverId, deps: {
      workspaceId, clock: integrationsClock, externalMcpServerRepo: store.repo, connect: session,
    } }),
    admissions: () => readAdmissions({ awaitFederation, readAdmissions: async () => {
      // Work around Jini bug 0854905ea2: reload leaves reports for disabled or removed roster rows.
      const rows = await store.repo.listByWorkspaceId(workspaceId);
      const enabled = new Set(rows.filter(row => row.enabled).map(row => row.serverId));
      return {
        connections: federation.reports().filter(row => enabled.has(row.connectionId)),
        configFailures: [...configFailures, ...federation.connectFailures()],
      };
    } }),
    awaitFederation,
    async close() {
      closed = true;
      bus.reset();
      await Promise.allSettled([boot, refresh]);
      const open = [...sessions];
      sessions.clear();
      await Promise.allSettled(open.map(session => session.close({})));
    },
  };
}
