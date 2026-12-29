import { ToolInputError, type ToolRegistry } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { ToolAccessLoweringError } from '@jini-ai/core/tool-access-change';
import {
  attachFederatedMcpTools, createFederationReloadCoordinator, createFederationRuntime,
  createMcpRosterChangeBus, defaultFederationMessages, readFrozenFederationToolNames,
  type FederationDeps, type McpSessionPort,
} from '@jini-ai/mcp/federation';
import { createServerAdmissionsReader } from '@jini-ai/mcp/federation/external-mcp-admissions';
import { createExternalMcpProbe } from '@jini-ai/mcp/federation/external-mcp-probe';
import { createHostedMcpConnectionGate, toResolvedFederatedConnections } from '@jini-ai/mcp/federation/hosted';
import { classifyJenziExtensionCall, jenziExtensionApprovalCards } from './tool-approval.ts';
import { mcpHttpSession } from './mcp-http-session.ts';
import { McpSignInNeeded } from './sign-in.ts';
import { integrationsClock, integrationsWorkspaceId, type openIntegrationsStore } from './store.ts';

type Store = ReturnType<typeof openIntegrationsStore>;
const settings = '/addons/connectors';
const messages = defaultFederationMessages;
const authError = () => new McpSignInNeeded();

type PluginGate = Parameters<typeof createHostedMcpConnectionGate>[0];

/** Tovu's extension runtime and roster bus, scoped to this local shell/profile. */
export function bindMcpFederation({ registry, store, ownerId, reporter, testOrigin, after, onAdmitted, confirmCall, isPluginEnabled, scopeFor }: {
  registry: ToolRegistry; store: Store; ownerId: string; reporter: ErrorReporter; testOrigin?: string;
  isPluginEnabled?: PluginGate['isPluginEnabled'];
  scopeFor?: PluginGate['scopeFor'];
  after: Promise<void>; onAdmitted?: () => void; confirmCall?: FederationDeps['confirmCall'];
}) {
  const { trackClient } = store;
  const session = mcpHttpSession(testOrigin, { trackClient });
  const pluginSession = mcpHttpSession(undefined, { plugin: true, trackClient });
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
  const gate = createHostedMcpConnectionGate({ workspaceId, repo: store.repo, isPluginEnabled: isPluginEnabled ?? (async () => false), scopeFor,
    reauthRequired: authError,
    revoked: () => new ToolInputError({ message: 'This integration or its tool access changed. Nothing was sent. Do not retry.' }),
    recovery: { accessHint: () => 'Review allowed tools in Add-ons → Connectors.', pluginOff: () => 'This integration is not enabled.' },
    logUnreadableRow: reportFailure,
  });
  const deps: FederationDeps = {
    messages, errorCode: 'EXTERNAL_MCP', scope: workspaceId,
    permissionGate: async ({ context }) => {
      if (context.principal.id !== ownerId) throw new ToolInputError({ message: 'Integration access not allowed.' });
    },
    assertConnectionUsable: ({ connectionId, call, run, principal }) => gate(connectionId, call, { run, principal }),
    onAuthFailed: ({ connectionId, error }) => store.signIn.reportAuthFailure(connectionId, error),
    readApprovalCards: () => jenziExtensionApprovalCards,
    hostConfirmation: ({ remoteName, arguments: args, declaredAnnotations }) =>
      classifyJenziExtensionCall({ toolName: remoteName, args, annotations: declaredAnnotations }).confirmation,
    ...(confirmCall ? { confirmCall: ({ context, request }) => confirmCall({ context, request: {
      ...request,
      ...(classifyJenziExtensionCall({ toolName: request.remoteName, args: request.arguments }).spends
        && { requiresFreshApproval: true }),
    } }) } : {}),
  };
  let configFailures: Array<{ connectionId: string; reason: string }> = [];
  const resolveConnections = async () => {
    const loaded = await store.configs();
    configFailures = loaded.failures.map(({ serverId, reason }) => ({ connectionId: serverId, reason }));
    const active = await Promise.all(loaded.configs.map(async config =>
      !config.provisionedByPluginId || await isPluginEnabled?.(config.provisionedByPluginId) ? config : null));
    return toResolvedFederatedConnections({ configs: active.filter(config => config !== null) });
  };
  const sessions = new Set<McpSessionPort>();
  let closed = false;
  const connect: Parameters<typeof attachFederatedMcpTools>[0]['connect'] = ({ connection }) => {
    if (closed || !('url' in connection.launch)) throw new Error('External MCP requires remote HTTP.');
    return (connection.config.provisionedByPluginId ? pluginSession : session)({ spec: connection.launch, requestTimeoutMs: connection.config.callTimeoutMs });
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
  const probeFor = (plugin: boolean) => createExternalMcpProbe({
    host: {
      readEnabledConfigs: async () => {
        const result = await store.configs();
        const configs = await Promise.all(result.configs.map(async config => {
          if (Boolean(config.provisionedByPluginId) !== plugin) return null;
          if (config.provisionedByPluginId && !await isPluginEnabled?.(config.provisionedByPluginId)) return null;
          return config;
        }));
        return { ...result, configs: configs.filter(config => config !== null) };
      },
      connectHttpSession: plugin ? pluginSession : session,
      reauthRequired: () => ({ code: 'MCP_AUTH_REJECTED', settingsLink: settings }),
      reauthResponseText: () => authError().message, settingsDeepLink: () => settings,
      reauthCode: 'MCP_AUTH_REJECTED',
      connectFailureText: ({ id }) => ({ auth: 'The server requires sign-in.', timeout: 'The server did not respond in time.',
        unreachable: 'Could not reach the MCP server.' })[id],
    },
  });
  return {
    notify: bus.notify,
    async refreshPluginRoster() { if (boot) await bus.notify({}); },
    knownToolNames: ({ serverId, admissionRevision }: { serverId: string; admissionRevision: string }) =>
      readFrozenFederationToolNames({ registry, connectionId: serverId, origin: { kind: 'roster', admissionRevision } }),
    async probe({ serverId }: { serverId: string }) {
      const row = await store.repo.findByServerId({ workspaceId, serverId });
      return probeFor(Boolean(row?.provisionedByPluginId))({ serverId, deps: {
        workspaceId, clock: integrationsClock, externalMcpServerRepo: store.repo,
      } });
    },
    admissions: () => readAdmissions({ awaitFederation, readAdmissions: async () => ({
      connections: federation.reports(),
      configFailures: [...configFailures, ...federation.connectFailures()],
    }) }),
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
