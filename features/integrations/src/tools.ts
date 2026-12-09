import { isDeepStrictEqual } from 'node:util';
import { requireInputRecord, requireToolPermission, ToolInputError, ToolPermissionDeniedError, type AgentToolDefinition } from '@jini-ai/core';
import type { AuthorizeFn } from '@jini-ai/core/contracts/events';
import type { ChatDeleteSurfaceDeps } from '@jini-ai/core/contracts/site/daemon-surface-exchanges';
import { resolveOperatorLocale } from '@jini-ai/core/operator-locale';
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
const copy = { settingsLocation: 'Add-ons → Integrations', listToolName: 'external_mcp_list' };
const original = createExternalMcpAgentToolCatalog({ copy });
const setup = original.find(({ name }) => name === 'external_mcp_save')!;
// Project the published schema to the anonymous transport accepted by the same hosted store.
const keys = ['id', 'label', 'enabled', 'url', 'transport', 'authMode', 'allowedToolNames', 'writeAllowedToolNames'];
const properties = (setup.inputSchema as { properties: Record<string, unknown> }).properties;
const schema = { ...setup.inputSchema, properties: {
  ...Object.fromEntries(keys.map(key => [key, properties[key]])),
  transport: { type: 'string', enum: ['streamable_http'] }, authMode: { type: 'string', enum: ['none'] },
} };
const diagnostics = createExternalMcpOperationsToolCatalog({ copy });
const deleteSpecs = createPermanentDeleteSpecs({ customCredentialIdSource: 'Add-ons' });
const deleteCatalog = createPermanentDeleteAgentToolCatalog({ specs: deleteSpecs });
const remove = deleteCatalog.find(tool => tool.name === 'external_mcp_delete')!;
const list = original.find(({ name }) => name === copy.listToolName)!;
export const integrationToolCatalog: readonly AgentToolDefinition[] = [
  { ...list, description: 'List the saved anonymous MCP servers and their current grants in Add-ons → Integrations.' },
  { ...setup, inputSchema: schema, inputExample: { id: 'example-mcp', url: 'https://example.org/mcp', transport: 'streamable_http', authMode: 'none', allowedToolNames: '', writeAllowedToolNames: '' },
    description: 'Propose adding or editing one anonymous hosted MCP server. Use id and url to configure it, or id and enabled/allowedToolNames/writeAllowedToolNames to change access. The owner must confirm every save. Add new servers with no grants, then probe and request changes to the verified tools.' },
  ...diagnostics.map(tool => tool.name === 'external_mcp_probe_connection'
    ? { ...tool, inputExample: { id: 'example-mcp' }, description: 'Probe a saved hosted MCP endpoint and list its advertised tools without calling any.' }
    : { ...tool, description: 'Read the assistant’s live MCP admissions and connection failures.' }),
  { ...remove, inputExample: { serverId: 'example-mcp' }, description: 'Permanently remove the saved MCP connection by serverId. Waits for one explicit owner confirmation.' },
];
const definitions = new Map(integrationToolCatalog.map(tool => [tool.name, tool]));

type ApprovalBindings = Pick<ExternalMcpToolDeps, 'defineSecretCardTool' | 'askThenReport' | 'approvalToolHandler'>;
export function integrationsToolRegistrations({ store, federation, ownerId, approvals, surfaces, createProbeLimiter, deleteServer }: {
  store: ReturnType<typeof openIntegrationsStore>; federation: ReturnType<typeof bindMcpFederation>;
  ownerId: string; approvals: ApprovalBindings & Pick<PermanentDeleteToolDeps, 'notConfirmedResult'>; surfaces: ChatDeleteSurfaceDeps;
  createProbeLimiter: ExternalMcpOperations['createProbeLimiter'];
  deleteServer: (input: { workspaceId: string; serverId: string }) => Promise<boolean>;
}) {
  const authorize: AuthorizeFn = async auth => ({
    allowed: auth.principalId === ownerId && auth.workspaceId === workspaceId && auth.permission === 'admin.integrations.manage',
    reason: 'Integration access is limited to the local owner.',
  });
  const unavailable = () => 'This integration requires sign-in.';
  const registrations = buildExternalMcpRegistrations({
    ...approvals, workspaceId, authorize, clock: integrationsClock, externalMcpServerRepo: store.repo,
    siteAssistantSecretSealer: store.sealer, siteAssistantSecretKeyring: store.keyring,
    externalMcpKnownToolNames: federation.knownToolNames, externalMcpProbe: federation.probe,
    externalMcpAccessSnapshot, ExternalMcpValidationError, applyExternalMcpAccess, parseArgs,
    parseAllowedToolNames, parseWriteAllowedToolNames, readExternalMcpToolGrants, catalog: original,
    unverifiedAccessMessage: () => 'Review the verified tool list in Add-ons → Integrations before changing access.',
    unverifiedConnectionMessage: 'Save the connection without tool grants first.',
    staleApprovalMessage: 'The connection changed. Request a new approval.',
    oauthUnavailableMessage: unavailable, accessErrorCode: 'EXTERNAL_MCP',
    requireToolPermission, resolveOperatorLocale, assertCredentialFreeField: store.assertFreeField,
    ForbiddenError: ToolPermissionDeniedError, appName: 'jenzi-external-mcp',
    secretCardOptions: { uriHost: 'jenzi' }, resolveExternalMcpOAuthRedirectUri: () => undefined,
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
    }, handler: (ctx: Parameters<typeof registration.handler>[0], options: Parameters<typeof registration.handler>[1]) => {
      if (registration.descriptor.id !== setup.name) return registration.handler(ctx, options);
      const input = requireInputRecord({ input: ctx.input });
      if (Object.keys(input).some(key => !keys.includes(key)) ||
          (input.authMode !== undefined && input.authMode !== 'none') ||
          (input.transport !== undefined && input.transport !== 'streamable_http')) {
        throw new ToolInputError({ message: 'Only anonymous hosted MCP connections are supported.' });
      }
      const configuration = Object.hasOwn(input, 'url') || Object.hasOwn(input, 'label') || Object.hasOwn(input, 'authMode');
      return registration.handler({ ...ctx, input: configuration
        ? { ...input, transport: 'streamable_http', authMode: 'none' } : input }, options);
    } }];
  });
}
