import { listProviderModels, testProviderConnection } from '@jini-ai/agent-runtime';
import { assistantGetExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/get-execution-credential';
import { assistantPutExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/put-execution-credential';
import { assistantDeleteExecutionCredentialRoute } from '@jini-ai/cms/admin-http/routes/assistant/delete-execution-credential';
import { assistantListModelsRoute } from '@jini-ai/cms/admin-http/routes/assistant/list-models';
import { assistantTestConnectionRoute } from '@jini-ai/cms/admin-http/routes/assistant/test-connection';
import type { Principal } from '@jini-ai/core';
import { err, hostedJsonRoute, validationError, type JsonRouteSpec } from '@jini-ai/core/contracts/server';
import { formatIncidentCopy, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import { rejectRoute } from '@jini-ai/core/errors/route-refusal';
import { ExecutionCredentialValidation, workspaceId, type ExecutionCredentials, googleCatalogFetch, savedKeyResult, bindProviderResolver } from '@jenzi/ai-providers/server';
import { endpoint } from '@jenzi/ai-providers';

export const providerRoutesPrefix = '/api/ai-providers/';
type ByokProbeBody = { protocol?: unknown; providerId?: unknown; baseUrl?: unknown };
type ProbeCredentialResolver = Parameters<typeof assistantListModelsRoute.handle>[0]['deps']['resolveProbeCredential'];
const manageAssistantPermission = 'assistant.manage';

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
  const resolve = bindProviderResolver(credentials, operator);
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
  const listStep = 'List provider models';
  // The probe routes return a verdict even for an outage. Only the status belongs in the incident.
  // An unclassified reply still says why (Jini has redacted the key), so the person keeps that text.
  // With no reply, or a model list that did not parse, the text is a raw exception: show plain copy.
  function verdict<T extends { kind: string; status?: number; detail?: string }>(result: T, step: string) {
    if (result.kind !== 'upstream_unavailable' && result.kind !== 'unknown') return result;
    const reason = result.status ? 'Provider returned HTTP ' + result.status : 'Provider unavailable';
    const cause = { kind: result.kind, status: result.status };
    const { errorId } = reporter.record({ step: step + ' (' + reason + ')', operation: 'jenzi.providers',
      error: new Error(reason, { cause }) });
    const unreadableList = step === listStep && result.status !== undefined && result.status < 300;
    const replied = result.kind === 'unknown' && result.status !== undefined && !unreadableList;
    const message = (replied && result.detail) || 'The provider is unavailable. Try again later.';
    return { ...result, detail: formatIncidentCopy({ message, reference: errorId }) };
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
        fetchFn: request.protocol === 'google' ? googleCatalogFetch(catalogFetch) : providerFetch }).then(result => verdict(savedKeyResult(result), listStep)),
    })), { manageAssistantPermission, resolveProbeCredential: placeholder, listModels: listProviderModels,
      noServerKeyMessage: 'Save a key for this provider before discovering models.' }),
    mount('test-connection', probe(assistantTestConnectionRoute)((deps, signal) => ({ ...deps,
      testConnection: (request, options) => testProviderConnection(request, { ...options, signal, fetchFn: providerFetch })
        .then(result => verdict(savedKeyResult(result), 'Test provider connection')),
    })), { manageAssistantPermission, resolveProbeCredential: placeholder, testConnection: testProviderConnection }),
  ];
}
