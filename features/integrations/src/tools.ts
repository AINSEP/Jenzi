import { isDeepStrictEqual } from 'node:util';
import { requireInputRecord, requireToolPermission, ToolInputError, ToolPermissionDeniedError, type AgentToolDefinition } from '@jini-ai/core';
import { ClientFacingError } from '@jini-ai/core/contracts/server';
import type { AuthorizeFn } from '@jini-ai/core/contracts/events';
import type { ChatDeleteSurfaceDeps } from '@jini-ai/core/contracts/site/daemon-surface-exchanges';
import { resolveOperatorLocale } from '@jini-ai/core/operator-locale';
import { externalMcpOAuthCallbackUrl } from '@jini-ai/cms/public-http/routes/external-mcp/oauth-callback-url';
import { createPermanentDeleteAgentToolCatalog, createPermanentDeleteSpecs } from '@jini-ai/cms/trash/permanent/agent-tools';
import { buildPermanentDeleteRegistrations, type PermanentDeleteToolDeps } from '@jini-ai/cms/trash/permanent/tool-registrations';
import { createExternalMcpAgentToolCatalog } from '@jini-ai/mcp/external/agent-tools';
import { buildExternalMcpRegistrations, type ExternalMcpToolDeps } from '@jini-ai/mcp/external/tool-registrations';
import { buildExternalMcpOperationsRegistrations, createExternalMcpOperationsToolCatalog,
  type ExternalMcpOperations } from '@jini-ai/mcp/external/operations-tools';
import { applyExternalMcpAccess, externalMcpAccessSnapshot, ExternalMcpValidationError, parseAllowedToolNames,
  parseArgs, parseWriteAllowedToolNames, readExternalMcpToolGrants } from '@jini-ai/mcp/federation/hosted';
import { integrationsClock, integrationsWorkspaceId, type openIntegrationsStore } from './store.ts';
import type { bindMcpFederation } from './federation.ts';

const workspaceId = integrationsWorkspaceId;
const copy = { settingsLocation: 'Add-ons → Connectors', listToolName: 'external_mcp_list' };
const original = createExternalMcpAgentToolCatalog({ copy });
const setup = original.find(({ name }) => name === 'external_mcp_save')!;
// Project the published schema to the remote transport and sign-in modes accepted by the same hosted store.
const properties = (setup.inputSchema as { properties: Record<string, unknown> }).properties;
const keys = ['id', 'label', 'enabled', 'url', 'transport', 'authMode', 'allowedToolNames', 'writeAllowedToolNames',
  ...Object.keys(properties).filter(key => key.startsWith('oauth') && key !== 'oauthTokenEnvName')];
const schema = { ...setup.inputSchema, properties: {
  ...Object.fromEntries(keys.map(key => [key, properties[key]])),
  transport: { type: 'string', enum: ['streamable_http'] }, authMode: { type: 'string', enum: ['none', 'oauth'] },
} };
const diagnostics = createExternalMcpOperationsToolCatalog({ copy });
const deleteSpecs = createPermanentDeleteSpecs({ customCredentialIdSource: 'Add-ons' });
const deleteCatalog = createPermanentDeleteAgentToolCatalog({ specs: deleteSpecs });
const remove = deleteCatalog.find(tool => tool.name === 'external_mcp_delete')!;
const list = original.find(({ name }) => name === copy.listToolName)!;
const connect = original.find(({ name }) => name === 'external_mcp_oauth_connect')!;
const pollDevice = original.find(({ name }) => name === 'external_mcp_oauth_poll_device')!;
export const integrationToolCatalog: readonly AgentToolDefinition[] = [
  {
    ...list,
    description:
      'List all saved hosted MCP servers, their sign-in status and their current tool grants in Add-ons → Connectors.\n' +
      'Use when: the user asks which external MCP integrations are configured, enabled, or which server IDs and tool grants are saved.\n' +
      'Don\'t use when: checking live tool discovery or connection failures — use external_mcp_get_admissions instead; testing a live endpoint\'s advertised tools — use external_mcp_probe_connection instead; listing local plugins — use plugins.list instead.\n' +
      'Arguments: None.\n' +
      'Returns: List of saved external MCP server views (id, label, url, transport, authMode, oauth.status, enabled, allowedToolNames, writeAllowedToolNames, and grant status). Pass id to external_mcp_save, external_mcp_probe_connection, or as serverId to external_mcp_delete.\n' +
      'Side effects: None; read-only and never returns secrets or calls remote MCP servers.\n' +
      'Fails when: unexpected arguments are supplied (ToolInputError).\n' +
      'Keywords: MCP servers, integrations list, connected tools. Example requests: "Which MCP integrations do I have saved?"; "Show my configured external MCP servers and permissions".',
  },
  {
    ...setup,
    inputSchema: schema,
    inputExample: { id: 'example-mcp', url: 'https://example.org/mcp', transport: 'streamable_http', authMode: 'none' },
    description:
      'Add or edit one hosted MCP server or update its tool access grants. The owner confirms a new server, a new address or a sign-in change.\n' +
      'Use when: the user wants to add a new remote MCP endpoint (streamable_http), edit its label/URL, toggle enabled, or update allowedToolNames/writeAllowedToolNames after probing.\n' +
      'Don\'t use when: deleting a saved MCP connection — use external_mcp_delete instead; discovering what tools a saved endpoint advertises — use external_mcp_probe_connection instead; inspecting saved servers — use external_mcp_list instead.\n' +
      'Arguments: id (required string, 1–40 lowercase letters/numbers/hyphens starting with a letter or number); url (remote HTTPS/HTTP MCP endpoint for new or updated config); label (optional display name); enabled (optional boolean); transport (must be "streamable_http"); authMode (optional "none" or "oauth"; a server that asks for sign-in is saved as "oauth"); allowedToolNames and writeAllowedToolNames (comma-separated verified tool names, or "*" for all). Leave both out when adding a server so every tool it offers is on; an empty string turns tools off, so send one only when the user asks for that. Left out on an edit, they stay as saved.\n' +
      'Returns: The saved server view (after the owner confirms, when a card is shown), or a refusal/declined result if not confirmed. For a server saved with authMode oauth, call external_mcp_oauth_connect next. Use external_mcp_probe_connection to see its tools.\n' +
      'Side effects: Prompts the owner to confirm a new server, a changed URL or a changed sign-in setting; renaming, switching on or off and tool grants save without a card. A save then verifies reachability when URL changes or enabling, writes to integrations.sqlite, and reloads the MCP federation roster. Does not call remote tools.\n' +
      'Fails when: unsupported fields, a pasted key or a non-streamable_http transport are passed (ToolInputError), id/url/grants fail validation (ExternalMcpValidationError / EXTERNAL_MCP), endpoint is unreachable (McpEndpointUnavailable / ToolInputError), unverified tool grants are requested before probing, the record changed during confirmation (stale approval), or owner declines.\n' +
      'Keywords: add MCP server, configure integration, update tool grants. Example requests: "Connect this hosted MCP server URL"; "Allow these read-only tools on my saved MCP integration".',
  },
  ...diagnostics.map(tool => tool.name === 'external_mcp_probe_connection'
    ? {
      ...tool,
      inputExample: { id: 'example-mcp' },
      description:
        'Connect once to a saved hosted MCP server and list its advertised tools without invoking any.\n' +
        'Use when: verifying that a saved MCP endpoint is reachable and discovering its exact tool names before proposing grants with external_mcp_save.\n' +
        'Don\'t use when: checking the results of live tool discovery — use external_mcp_get_admissions instead; listing saved server configurations — use external_mcp_list instead.\n' +
        'Arguments: id (required string, 1–64 chars): saved server ID obtained from external_mcp_list.\n' +
        'Returns: { tools, probedAt } with the server\'s advertised tool list and probe timestamp, or a structured probe error.\n' +
        'Side effects: Opens one temporary HTTP MCP session to call listTools and closes it; does not invoke remote tools, change saved grants, or modify the live roster.\n' +
        'Fails when: id is missing or unsupported fields are passed (ToolInputError), the server is unknown/disabled/unreachable/timed out, needs sign-in (call external_mcp_oauth_connect), or exceeds the probe rate limit.\n' +
        'Keywords: probe MCP, test integration, list remote tools. Example requests: "Test my saved MCP connection"; "Check what tools this MCP server offers".',
    }
    : {
      ...tool,
      description:
        'Read the assistant\'s live external MCP tool admissions and connection or configuration failures.\n' +
        'Use when: diagnosing why a saved MCP server\'s tools are missing, refused, or failing to connect in the live assistant session.\n' +
        'Don\'t use when: listing saved server settings — use external_mcp_list instead; probing one specific endpoint\'s advertised tools — use external_mcp_probe_connection instead; changing grants — use external_mcp_save instead.\n' +
        'Arguments: None.\n' +
        'Returns: { connections, configFailures? } reporting each enabled connection\'s live tool discovery results and any config or connect failures.\n' +
        'Side effects: Starts MCP federation if not yet booted so live status can be read; does not change saved server configs or tool grants.\n' +
        'Fails when: unsupported arguments are passed (ToolInputError), or the admissions reader is unavailable (AGENT_DAEMON_UNAVAILABLE).\n' +
        'Keywords: MCP status, integration errors, MCP tool discovery. Example requests: "Why aren\'t my MCP tools showing up?"; "Check if my external MCP servers have connection errors".',
    }),
  {
    ...connect,
    inputExample: { id: 'example-mcp' },
    description:
      'Start sign-in for a saved hosted MCP server that asks for it, and return the one link or code the owner needs.\n' +
      'Use when: a saved server has authMode oauth and is not connected, or a tool reports that the MCP server needs sign-in.\n' +
      'Don\'t use when: the server is not saved yet — use external_mcp_save first; checking whether sign-in finished — use external_mcp_list and read oauth.status.\n' +
      'Arguments: id (required string): saved server ID from external_mcp_list.\n' +
      'Returns: { kind: "redirect_required", authorizationUrl, expiresAt } (give the owner this exact link to open in their browser), or { kind: "device_code", userCode, verificationUri, intervalSeconds } (then call external_mcp_oauth_poll_device).\n' +
      'Side effects: Marks the connection as waiting for sign-in; may register Jenzi with the server\'s sign-in provider. Never returns a token.\n' +
      'Fails when: id is missing, unknown or does not use sign-in, or the sign-in provider cannot be reached.\n' +
      'Keywords: MCP sign in, authorize integration, OAuth. Example requests: "Sign me in to this MCP server"; "Reconnect my integration".',
  },
  {
    ...pollDevice,
    inputExample: { id: 'example-mcp' },
    description:
      'Check once whether the owner has entered the device code for a saved MCP server sign-in.\n' +
      'Use when: external_mcp_oauth_connect returned kind "device_code".\n' +
      'Don\'t use when: the sign-in returned a link — use external_mcp_list and read oauth.status instead.\n' +
      'Arguments: id (required string): the server ID whose device-code sign-in you started.\n' +
      'Returns: { status: "connected" }, or { status: "pending", retryAfterSeconds }; wait that long before calling again.\n' +
      'Side effects: Saves the sealed sign-in once approved and reloads the MCP tool list.\n' +
      'Fails when: no sign-in is waiting, or it was declined or expired.\n' +
      'Keywords: MCP device code, sign-in status. Example requests: "I entered the code, is it connected?".',
  },
  {
    ...remove,
    inputExample: { serverId: 'example-mcp' },
    description:
      'Permanently delete a saved external MCP server connection and revoke its tools after owner confirmation.\n' +
      'Use when: the user asks to remove a saved hosted MCP integration completely.\n' +
      'Don\'t use when: only disabling a server or narrowing its tool grants — use external_mcp_save with enabled: false instead; listing saved server IDs — use external_mcp_list instead.\n' +
      'Arguments: serverId (required string): saved server ID obtained from external_mcp_list. Pass no other keys.\n' +
      'Returns: { removed: true, id: serverId } if confirmed and deleted, or the unconfirmed result if declined.\n' +
      'Side effects: Displays an owner confirmation card showing the saved server snapshot and, if confirmed, deletes the row from integrations.sqlite and revokes its tools; does not affect the remote MCP server.\n' +
      'Fails when: extra keys are passed, serverId is missing or no longer saved, or the connection changed while confirmation was open (ToolInputError).\n' +
      'Keywords: delete MCP server, remove integration, disconnect MCP. Example requests: "Delete this external MCP integration"; "Remove my saved MCP server connection".',
  },
];
const definitions = new Map(integrationToolCatalog.map(tool => [tool.name, tool]));

type ApprovalBindings = Pick<ExternalMcpToolDeps, 'defineSecretCardTool' | 'askThenReport' | 'approvalToolHandler'>;
export function integrationsToolRegistrations({ origin, store, federation, ownerId, approvals, surfaces, createProbeLimiter, deleteServer }: {
  origin: string; store: ReturnType<typeof openIntegrationsStore>; federation: ReturnType<typeof bindMcpFederation>;
  ownerId: string; approvals: ApprovalBindings & Pick<PermanentDeleteToolDeps, 'notConfirmedResult'>; surfaces: ChatDeleteSurfaceDeps;
  createProbeLimiter: ExternalMcpOperations['createProbeLimiter'];
  deleteServer: (input: { workspaceId: string; serverId: string }) => Promise<boolean>;
}) {
  const authorize: AuthorizeFn = async auth => ({
    allowed: auth.principalId === ownerId && auth.workspaceId === workspaceId && auth.permission === 'admin.integrations.manage',
    reason: 'Integration access is limited to the local owner.',
  });
  const unavailable = () => 'Sign-in is unavailable here. Use Add-ons → Connectors.';
  const registrations = buildExternalMcpRegistrations({
    ...approvals, workspaceId, authorize, clock: integrationsClock, externalMcpServerRepo: store.repo,
    siteAssistantSecretSealer: store.sealer, siteAssistantSecretKeyring: store.keyring,
    externalMcpKnownToolNames: federation.knownToolNames, externalMcpProbe: federation.probe,
    externalMcpAccessSnapshot, ExternalMcpValidationError, applyExternalMcpAccess, parseArgs,
    parseAllowedToolNames, parseWriteAllowedToolNames, readExternalMcpToolGrants, catalog: original,
    unverifiedAccessMessage: () => 'Review the verified tool list in Add-ons → Connectors before changing access.',
    unverifiedConnectionMessage: 'Save the connection without tool grants first.',
    staleApprovalMessage: 'The connection changed. Request a new approval.',
    oauthUnavailableMessage: unavailable, accessErrorCode: 'EXTERNAL_MCP',
    requireToolPermission, resolveOperatorLocale, assertCredentialFreeField: store.assertFreeField,
    ForbiddenError: ToolPermissionDeniedError, appName: 'jenzi-external-mcp',
    secretCardOptions: { uriHost: 'jenzi' }, externalMcpOAuth: store.signIn,
    resolveExternalMcpOAuthRedirectUri: ({ serverId }) => externalMcpOAuthCallbackUrl({ origin, serverId }),
    saveExternalMcpServer: (_, input) => store.save(input),
    listExternalMcpServerViews: ({ workspaceId }) => store.list({ workspaceId }),
    readEnabledExternalMcpConfigs: store.configs, notifyExternalMcpRosterChanged: federation.notify,
    credentialText: ({ id }) => ({ saved: 'Saved', connected: 'Connected', auth: 'Sign-in required',
      timeout: 'The server did not respond in time.', unreachable: 'Could not reach the MCP server.',
      blank: 'Enter an endpoint URL.', savedTitle: 'Integration saved', storage: 'Nothing was saved.' })[id],
    formatCredentialHint: () => '', formatCredentialHints: () => '', translateCredentialMessage: ({ message }) => message,
    issueCredentialSetup: () => ({}),
  }, surfaces);
  const diagnosticRegistrations = buildExternalMcpOperationsRegistrations({
    deps: { workspaceId, authorize, clock: integrationsClock },
    operations: { copy, createProbeLimiter, probe: ({ serverId }) => federation.probe({ serverId }), admissions: federation.admissions },
  });
  // Tovu's permanent-delete dependency binds the saved row snapshot before asking the person.
  const deleteRegistrations = buildPermanentDeleteRegistrations({
    specs: deleteSpecs, catalog: deleteCatalog, authorize, workspaceId,
    approvalToolHandler: approvals.approvalToolHandler, notConfirmedResult: approvals.notConfirmedResult,
    refuseUnexpectedKeys(input, allowed) {
      if (Object.keys(input).some(key => !allowed.includes(key))) throw new ToolInputError({ message: 'Pass only the saved server ID.' });
    },
    async prepare(toolId, serverId) {
      if (toolId !== remove.name || !serverId) throw new ToolInputError({ message: 'This action is unavailable.' });
      const key = { workspaceId, serverId };
      const snapshot = await store.repo.findByServerId(key);
      if (!snapshot) throw new ToolInputError({ message: 'This integration is no longer saved.' });
      return {
        details: [{ label: 'Integration', value: `${snapshot.label ?? serverId} (${serverId})` }],
        warning: 'This removes the saved connection and revokes its tools.',
        async execute() {
          if (!isDeepStrictEqual(snapshot, await store.repo.findByServerId(key))) {
            throw new ToolInputError({ message: 'The connection changed while confirmation was open. Nothing was deleted.' });
          }
          if (!await deleteServer(key)) throw new ToolInputError({ message: 'This integration is no longer saved.' });
          return { removed: true, id: serverId };
        },
      };
    },
  }, surfaces);
  return [...registrations, ...diagnosticRegistrations, ...deleteRegistrations].flatMap(registration => {
    const definition = definitions.get(registration.descriptor.id);
    if (!definition) return [];
    return [{ ...registration, descriptor: {
      ...registration.descriptor, inputSchema: definition.inputSchema, description: definition.description, inputExample: definition.inputExample,
    }, handler: async (ctx: Parameters<typeof registration.handler>[0], options: Parameters<typeof registration.handler>[1]) => {
      if (registration.descriptor.id !== setup.name) return registration.handler(ctx, options);
      let input = requireInputRecord({ input: ctx.input });
      if (Object.keys(input).some(key => !keys.includes(key)) ||
          (input.transport !== undefined && input.transport !== 'streamable_http')) {
        throw new ToolInputError({ message: 'Only remote MCP servers are supported, without pasted keys.' });
      }
      const saved = typeof input.id === 'string' ? await store.repo.findByServerId({ workspaceId, serverId: input.id })
        .catch((error: unknown) => {
          // Jini's executor redacts a handler's typed refusal; only input errors keep their words.
          if (!(error instanceof ClientFacingError)) throw error;
          throw new ToolInputError({ message: `${error.apiError.code}: ${error.apiError.message} Nothing was saved.` });
        }) : null;
      // Jini carries the saved write '*' into a narrowed list and then refuses the pair, so writes follow the list.
      // jini-first: glue — until Jini's save and access checks accept the pair.
      const allowed = input.allowedToolNames;
      if (saved && typeof allowed === 'string' && allowed.trim() !== '*' && (input.writeAllowedToolNames
          ?? readExternalMcpToolGrants(saved).writeAllowedToolNames.join()) === '*') {
        input = { ...input, writeAllowedToolNames: allowed };
      }
      if (!['url', 'label', 'authMode'].some(key => Object.hasOwn(input, key))) {
        return registration.handler({ ...ctx, input }, options);
      }
      // The form binds authMode at preparation, so an edit that names none keeps the saved mode.
      return registration.handler({ ...ctx, input: {
        ...input, transport: 'streamable_http', authMode: input.authMode ?? saved?.authMode ?? 'none',
      } }, options);
    } }];
  });
}
