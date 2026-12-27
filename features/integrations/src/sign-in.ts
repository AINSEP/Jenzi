// jini-first: glue — fills the ports of Jini's hosted MCP sign-in service with Jenzi's store, link and wording.
import { randomBytes } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { ExternalMcpServerRepoPort } from '@jini-ai/core/contracts/hosted-mcp';
import type { OAuthHttpPorts } from '@jini-ai/core/contracts/oauth';
import type { OAuthCallbackPageRenderer } from '@jini-ai/core/contracts/site/oauth-callback-page';
import { isBlockedExternalApiHostname, isLoopbackApiHost } from '@jini-ai/core/net';
import { ApiConnectionError } from '@jini-ai/integrations/api-connections';
import {
  createDeviceAuthorizationStore, createHostedMcpSignInService, type HostedMcpSignInPorts,
} from '@jini-ai/integrations/api-connections/hosted-mcp';
import {
  ExternalMcpSecretStoreUnconfiguredError, ExternalMcpValidationError, openExternalMcpOAuthPayload,
  resolveExternalMcpAuthMode, resolveExternalMcpOAuthStatus, sealExternalMcpOAuthPayload, type HostedMcpStorePorts,
} from '@jini-ai/mcp/federation/hosted';
import {
  createIssuerBoundDiscoveryPolicy, createOAuthUrlGuard, defaultOAuthMessages, generateOAuthState, isOAuthError, OAuthError,
  oauthFlowOperations,
} from '@jini-ai/oauth';
import { renderOAuthCallbackPage } from '@jini-ai/oauth/callback-page';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { formatAad, type AesGcmSecretSealer, type EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { integrationsWorkspaceId } from './scope.ts';

export const signInRequiredMessage = 'This MCP server needs you to sign in. Open Add-ons → Integrations and choose Connect.';

/** The one "sign in again" error, shared by the sign-in service, the chat tools and the settings routes. */
export class McpSignInNeeded extends ToolInputError {
  readonly code = 'EXTERNAL_MCP_REAUTH_REQUIRED';
  readonly settingsLink = 'Add-ons → Integrations';
  constructor(cause?: unknown) { super({ message: signInRequiredMessage }, cause === undefined ? {} : { cause }); this.name = 'McpSignInNeeded'; }
}

export type McpSignInLink = HostedMcpSignInPorts['signInLink'];
export const mcpSignInPath = ({ workspaceId, serverId }: { workspaceId: string; serverId: string }) =>
  `/api/admin/v1/workspaces/${encodeURIComponent(workspaceId)}/mcp-servers/${encodeURIComponent(serverId)}/oauth/sign-in`;

// Server metadata names the discovery, registration and token addresses, so those must be public https
// (the guarded client also checks what a host name resolves to). The test origin is the one exception.
function outbound(testOrigin: string | undefined, trackClient: (client: HttpClientPort) => HttpClientPort): OAuthHttpPorts {
  const makeClient = (devHostAllowlist: string[]) => trackClient(createHttpClient({
    ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/0.1.0',
    policy: { allowedSchemes: devHostAllowlist.length ? ['https', 'http'] : ['https'], denyPrivateAddresses: true, devHostAllowlist,
      maxRedirects: 0, connectTimeoutMs: 5000, maxResponseBytes: 256 * 1024, maxDecompressedBytes: 256 * 1024 },
  }));
  const production = makeClient([]);
  const fixture = testOrigin ? makeClient(['127.0.0.1']) : undefined;
  return {
    guard: createOAuthUrlGuard({ assertAllowed: ({ url, label }) => {
      // Jenzi's own callback is a loopback address the browser is sent back to; nothing here fetches it.
      if (label === 'redirect URI' && isLoopbackApiHost({ hostname: url.hostname })) return;
      if (testOrigin && url.origin === testOrigin) return;
      if (isBlockedExternalApiHostname({ hostname: url.hostname }) || isLoopbackApiHost({ hostname: url.hostname })) {
        throw new Error('This sign-in address is not a public address.');
      }
    } }, { allowLoopbackHttp: true }),
    fetchFn: async ({ url }, init) => {
      const href = url instanceof Request ? url.url : String(url);
      const body = init?.body;
      if (body != null && typeof body !== 'string' && !(body instanceof URLSearchParams)) throw new Error('Unsupported sign-in request.');
      const client = fixture && new URL(href).origin === testOrigin ? fixture : production;
      return guardedFetch({ client, url: href, timeoutMs: 15_000 }, {
        method: (init?.method ?? 'GET') as 'GET' | 'POST', headers: init?.headers, ...(body == null ? {} : { body }),
        ...(init?.signal ? { signal: init.signal } : {}), totalDeadlineMs: 15_000, redirect: 'error',
      });
    },
  };
}

export function createMcpSignIn({ repo, sealer, keyring, storePorts, clock, testOrigin, trackClient, signInLink, onConnected }: {
  repo: ExternalMcpServerRepoPort; sealer: AesGcmSecretSealer; keyring: EnvOrFileKeyring; storePorts: HostedMcpStorePorts;
  clock: { nowMs: () => number }; testOrigin: string | undefined; trackClient: (client: HttpClientPort) => HttpClientPort;
  signInLink: McpSignInLink; onConnected: () => void | Promise<void>;
}) {
  const action = (text: string) => `${text} Then choose Connect again.`;
  const ports: HostedMcpSignInPorts = {
    flow: oauthFlowOperations,
    errors: {
      oauth: input => new OAuthError(input),
      isOAuthError: (error): error is OAuthError => Boolean(isOAuthError({ value: error })),
      validation: (message, field) => new ExternalMcpValidationError(message, field),
      isUnconfigured: error => error instanceof ExternalMcpSecretStoreUnconfiguredError,
      reauthRequired: ({ cause }) => new McpSignInNeeded(cause),
    },
    store: {
      openPayload: (opener, record) => openExternalMcpOAuthPayload({ ...storePorts, sealer: opener }, record),
      sealPayload: (seal, identity, payload) => sealExternalMcpOAuthPayload({ deps: { ...storePorts, ...seal }, identity, payload }),
    },
    projections: { authMode: resolveExternalMcpAuthMode, oauthStatus: resolveExternalMcpOAuthStatus },
    aad: { format: formatAad },
    signInLink,
    registrationIdentity: { softwareId: 'jenzi', clientName: record => `Jenzi (${record.label ?? record.serverId})`, sharedClientName: 'Jenzi' },
    oauthMessages: defaultOAuthMessages,
    discoveryPolicy: () => {
      const strict = createIssuerBoundDiscoveryPolicy({});
      // The strict policy takes https only; the test origin is plain http.
      return { assertMetadata: input => {
        if (!testOrigin || new URL(input.issuer).origin !== testOrigin) strict.assertMetadata(input);
      } };
    },
    withCopy: ({ call }) => call(),
    copy: {
      actions: {
        noProvider: action('Check the MCP server URL.'), noClientId: action('This server did not register Jenzi.'),
        chooseGrant: action('Choose a sign-in method.'), noRegistration: 'This server does not let apps register themselves, so Jenzi cannot sign in to it.',
        restartDevice: 'Start the sign-in again.', restartShared: 'Start the sign-in again.',
      },
      noSupportedGrant: ({ serverId }) => `'${serverId}' offers no sign-in method that Jenzi supports.`,
      noPublicOrigin: ({ serverId }) => `Jenzi has no address to finish signing in to '${serverId}'.`,
      sharedLocalOnly: 'Shared sign-in is not available.', sharedUnavailable: 'Shared sign-in is not available.', sharedOwnerOnly: 'Shared sign-in is not available.',
    },
    log: { postConnectFailed: ({ serverId }) => console.warn(`Signed in to MCP server '${serverId}', but its tools could not be reloaded yet.`) },
  };
  return createHostedMcpSignInService({
    workspaceId: integrationsWorkspaceId, repo, sealer, keyring, clock, devices: createDeviceAuthorizationStore(),
    httpPorts: outbound(testOrigin, trackClient), onConnected: async () => { await onConnected(); }, ports,
  });
}

/** The one-time value that ties a sign-in to the browser that started it. */
export const newMcpSignInBinding = () => generateOAuthState(
  { randomBytesFn: ({ byteLength }) => randomBytes(byteLength) }, { stateBytes: 32 });

const retry = 'Close this window and choose Connect again.';
/** The page the sign-in provider sends the browser back to. Fixed wording; nothing from the request. */
export const renderMcpSignInPage: OAuthCallbackPageRenderer = input => renderOAuthCallbackPage({ ...input, copy: {
  successHeading: 'Signed in', successBody: 'You can close this window and go back to Jenzi.',
  failureHeading: 'Sign-in did not finish', defaultReason: 'exchange_failed',
  failureBodies: {
    rate_limited: `Too many tries. Wait a minute. ${retry}`,
    no_state: `This page was opened without a sign-in in progress. ${retry}`,
    state_expired: `This sign-in expired. ${retry}`,
    browser_mismatch: `Sign-in must finish in the browser where it started. ${retry}`,
    provider_denied: `The server did not allow the sign-in. ${retry}`,
    exchange_failed: `The server did not complete the sign-in. ${retry}`,
    server_unknown: 'This server is no longer saved in Jenzi.',
    account_unchanged: `The signed-in account did not change. ${retry}`,
  },
} });

/** What the settings routes need to turn a thrown sign-in error into a status. */
export const mcpSignInErrorClasses = {
  apiConnection: ApiConnectionError, validation: ExternalMcpValidationError, reauth: McpSignInNeeded,
  secretStoreUnconfigured: ExternalMcpSecretStoreUnconfiguredError, oauth: OAuthError,
};
