import { VENDOR_API_BASE_URLS } from '@jini-ai/integrations/media-providers/catalog';
import { resolveProbeCredential, type ResolveProbeCredentialInput } from '@jini-ai/cms/admin-http/routes/assistant/stored-credential-probe';
import { rejectRoute } from '@jini-ai/core/errors/route-refusal';
import { workspaceId, type ExecutionCredentials } from './credentials.ts';
import { presets } from './vendor.ts';

export { ExecutionCredentialValidation, workspaceId, type ExecutionCredentials } from './credentials.ts';

// Jini 0.7.20 puts the Google catalog key in the query. Keep it out of request URLs,
// using the same header as Jini's connection test and turn adapter.
export const googleCatalogFetch = (send: typeof fetch): typeof fetch => (input, init) => {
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
export function savedKeyResult<T extends { kind: string }>(result: T) {
  return result.kind === 'auth_failed'
    ? { ...result, detail: 'The provider rejected the saved key. Check the key and save it again.' }
    : result;
}

export function bindProviderResolver(credentials: ExecutionCredentials, operator: { id: string }) {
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
  return resolve;
}
