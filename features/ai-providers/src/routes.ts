import { listProviderModels, testProviderConnection } from '@jini-ai/agent-runtime';
import { VENDOR_API_BASE_URLS } from '@jini-ai/integrations/media-providers/catalog';
import { assistantGetExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/get-execution-credential';
import { assistantPutExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/put-execution-credential';
import { assistantDeleteExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/delete-execution-credential';
import { assistantListModelsRoute } from '@jini-ai/cms/admin-http/routes/assistant/list-models';
import { assistantTestConnectionRoute } from '@jini-ai/cms/admin-http/routes/assistant/test-connection';
import { resolveProbeCredential, type ResolveProbeCredentialInput } from '@jini-ai/cms/admin-http/routes/assistant/stored-credential-probe';
import type { Principal } from '@jini-ai/core';
import { err, hostedJsonRoute, validationError, type JsonRouteSpec } from '@jini-ai/core/contracts/server';
import { formatIncidentCopy, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import { rejectRoute } from '@jini-ai/core/errors/route-refusal';
import { ExecutionCredentialValidation, workspaceId, type ExecutionCredentials } from './credentials.ts';
import { endpoint, presets } from './vendor.ts';

export const providerRoutesPrefix = '/api/ai-providers/';
type ByokProbeBody = { protocol?: unknown; providerId?: unknown; baseUrl?: unknown };
type ProbeCredentialResolver = Parameters<typeof assistantListModelsRoute.handle>[0]['deps']['resolveProbeCredential'];
const manageAssistantPermission = 'assistant.manage';

// Jini 0.7.20 puts the Google catalog key in the query. Keep it out of request URLs,
// using the same header as Jini's connection test and turn adapter.
const googleCatalogFetch = (send: typeof fetch): typeof fetch => (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const key = url.searchParams.get('key');
  if (!key || url.origin !== VENDOR_API_BASE_URLS.google || url.pathname !== '/v1beta/models') {
    throw new Error('Unexpected model catalog request.');
  }
  url.searchParams.delete('key');
  const headers = new Headers(init?.headers);
  headers.set('x-goog-api-key', key);
  return send(url, { ...init, headers, redirect: 'error' });
};

// Both Jenzi probes use the saved key. Keep the provider's header names out of the form.
function savedKeyResult<T extends { kind: string }>(result: T) {
  return result.kind === 'auth_failed'
    ? { ...result, detail: 'The provider rejected the saved key. Check the key and save it again.' }
    : result;
}

export function providerRoutes({ credentials, operator, host, reporter, providerFetch, catalogFetch = fetch }: {
  credentials: ExecutionCredentials;
  reporter: ErrorReporter;
  operator: Principal;
  host: Parameters<typeof hostedJsonRoute>[0]['host'];
  /** Fixtures only. Unset, Jini connects to the address it checked instead of using global fetch. */
  providerFetch?: typeof fetch;
  catalogFetch?: typeof fetch;
}) {
  function mount<I, O, D, C extends { id: string }>(path: string, spec: JsonRouteSpec<I, O, D, C>, deps: NoInfer<D>) {
    return hostedJsonRoute({ host, deps, spec: { ...spec, path: providerRoutesPrefix + path, requireSameOrigin: true,
      ports: {
        // The Jenzi API first checks the loopback Host header and same-origin browser request.
        authenticate: () => operator as C,
        authorize: ({ context, permission }) => {
          if (context?.id !== operator.id || permission !== manageAssistantPermission) {
            rejectRoute({ status: 403, error: 'Only the local owner can manage execution credentials.', code: 'FORBIDDEN' });
          }
        },
      } } });
  }
  async function resolve(input: ResolveProbeCredentialInput, protocol: string) {
    // Jini's resolver omits the preset id. Recover it only from a unique, already validated pair.
    const [preset, duplicate] = presets.filter(row => row.protocol === protocol && row.baseUrl === input.requestedBaseUrl);
    if (!preset || duplicate || input.useStoredCredential ||
      !input.useAdminStoredCredential || input.typedKey || input.principalId !== operator.id) {
      return rejectRoute({ status: 400, error: 'Save a key for this provider before probing its fixed endpoint.', code: 'VALIDATION_ERROR' });
    }
    const credential = await resolveProbeCredential({ input, subjects: { admin: 'execution', site: 'site' },
      openAdmin: ({ principalId }) => credentials.open({
        workspaceId, principalId, protocol, providerId: preset.id, baseUrl: preset.baseUrl,
      }), openSite: async () => null });
    if (credential.ok && !credential.apiKey) {
      return rejectRoute({ status: 400, error: 'No key is connected to this provider.', code: 'VALIDATION_ERROR' });
    }
    return credential;
  }
  // The shared probe policy receives the endpoint but not its protocol. Bind that pair at the
  // request boundary before it can open the vault, and carry cancellation into Jini's network port.
  function probe<I extends { protocol: string; baseUrl: string }, O, D extends {
    resolveProbeCredential: ProbeCredentialResolver;
  }, C extends { id: string }>(spec: JsonRouteSpec<I, O, D, C>) {
    return (scoped: (deps: D, signal?: AbortSignal) => D): JsonRouteSpec<I, O, D, C> => ({
      ...spec,
      parse(raw) {
        const body = raw.body as ByokProbeBody | null;
        if (!endpoint(body?.protocol, body?.providerId, body?.baseUrl)) {
          return err({ error: validationError({ message: 'Choose a supported provider and its fixed vendor endpoint.' }) });
        }
        return spec.parse(raw);
      },
      handle(args, options) {
        return spec.handle({ ...args, deps: { ...scoped(args.deps, options?.signal),
          resolveProbeCredential: input => resolve(input, args.input.protocol) } }, options);
      },
    });
  }
  // The probe routes return a verdict even for an outage. Only the status belongs in the incident.
  function verdict<T extends { kind: string; status?: number }>(result: T, step: string) {
    if (result.kind !== 'upstream_unavailable') return result;
    const reason = result.status ? 'Provider returned HTTP ' + result.status : 'Provider unavailable';
    const { errorId } = reporter.record({ step: step + ' (' + reason + ')', operation: 'jenzi.providers', error: new Error(reason) });
    return { ...result, detail: formatIncidentCopy({ message: 'The provider is unavailable. Try again later.', reference: errorId }) };
  }

  const placeholder: ProbeCredentialResolver = input => resolve(input, '');
  return [
    mount('credential', assistantGetExecutionCredentialRoute, { workspaceId, readExecutionCredential: credentials.status }),
    mount('credential', assistantPutExecutionCredentialRoute, { workspaceId, writeExecutionCredential: credentials.save, errorMappings: [
      { matches: ({ err }) => err instanceof ExecutionCredentialValidation, status: 400, code: 'EXECUTION_CREDENTIAL_VALIDATION_ERROR' },
    ] }),
    mount('credential', assistantDeleteExecutionCredentialRoute, { workspaceId, clearExecutionCredential: credentials.disconnect }),
    mount('models', probe(assistantListModelsRoute)((deps, signal) => ({ ...deps,
      listModels: (request, options) => listProviderModels(request, { ...options, signal,
        fetchFn: request.protocol === 'google' ? googleCatalogFetch(catalogFetch) : providerFetch }).then(result => verdict(savedKeyResult(result), 'List provider models')),
    })), { manageAssistantPermission, resolveProbeCredential: placeholder, listModels: listProviderModels,
      noServerKeyMessage: 'Save a key for this provider before discovering models.' }),
    mount('test-connection', probe(assistantTestConnectionRoute)((deps, signal) => ({ ...deps,
      testConnection: (request, options) => testProviderConnection(request, { ...options, signal, fetchFn: providerFetch })
        .then(result => verdict(savedKeyResult(result), 'Test provider connection')),
    })), { manageAssistantPermission, resolveProbeCredential: placeholder, testConnection: testProviderConnection }),
  ];
}
