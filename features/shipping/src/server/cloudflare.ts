import manifest from '@jini-ai/agent-plugins/cloudflare/jini-deploy-targets.json' with { type: 'json' };
import { ToolInputError } from '@jini-ai/core';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { createDeployHostKit } from '@jini-ai/devops/deploy/site/deploy-targets/host-kit';
import { loadDeployTargetRegistry } from '@jini-ai/devops/deploy/site/deploy-targets/registry';
import { planStaticPublish } from '@jini-ai/devops/deploy/site/static-publish/adapter';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { normalizeCredentialToken } from '@jini-ai/platform/secrets/credential-token';
import type { CloudflareConnection, CloudflarePlan } from '../receipt.ts';
import type { ShippingTransport } from './github.ts';

export const cloudflareTarget = 'cloudflare-pages';
export const unavailable = 'Publishing is disabled until Jenzi can verify Cloudflare project ownership at creation and upload.';
export function refusePages(message: string): never { throw new ToolInputError({ message }); }
export const staleCode = 'SHIP_PLAN_STALE';
export const stale = (): never => refusePages(staleCode + ': The Pages review changed or expired. Plan again in the original window.');

export type CloudflareSecrets = {
  resolveForTool(input: { appId: string; name: 'CLOUDFLARE_API_TOKEN' | 'GITHUB_TOKEN' | 'GITHUB_PAGES_TOKEN' }): Promise<{ id: string; value: string } | undefined>;
  saveCloudflare(appId: string, secretId: string, input: { accountId: string; project: string; revision: number }, signal: AbortSignal): Promise<CloudflareConnection>;
  cloudflareConnection(appId: string): Promise<CloudflareConnection | undefined>;
  openCloudflare(appId: string, id: string, revision: number): Promise<{ token: string; accountId: string; project: string } | undefined>;
};
export type Remote = { appId: string; projectId: string; branch: string; deploymentId: string | null; requestId: string; production: string | null };
/** Server-injected hermetic simulator only. No JSON field or environment setting grants write access.
 * Its transport owns the expected-absence/ownership check inside each simulated mutation. */
export type CloudflareFixture = {
  inspect(accountId: string, project: string): Remote | undefined;
  fetch(url: string, init: RequestInit, approved?: { appId: string; plan: CloudflarePlan }): Promise<Response>;
  readProof(url: string, signal: AbortSignal): Promise<string>;
  verifyAction(url: string, signal: AbortSignal): Promise<boolean>;
};

export const validAccount = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
export const validProject = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value);
export const pagesUrl = (project: string) => 'https://' + project + '.pages.dev';

/** Load only this pinned built-in asset. No path or module ID is supplied by the app. */
export async function pagesRegistry(workspaceId: string) {
  return loadDeployTargetRegistry({ workspaceId, async loadContributions({ definition }) {
    const parsed = definition.parse({ raw: JSON.stringify(manifest) });
    const descriptor = parsed.ok && parsed.descriptors.find(item => item.id === cloudflareTarget);
    if (!descriptor || descriptor.module !== 'targets/cloudflare-pages.mjs') return refusePages('Cloudflare Pages is unavailable.');
    // @ts-expect-error The published Cloudflare plugin is a JavaScript asset without declarations.
    const bundle = await import('@jini-ai/agent-plugins/cloudflare/targets/cloudflare-pages.mjs');
    const module = definition.validate({ exported: bundle.default });
    if (typeof module === 'string') return refusePages('Cloudflare Pages could not be loaded.');
    return { items: [{ pluginId: 'cloudflare', descriptor, module }], refusals: [] };
  } });
}

/** Production is GET-only, even if a future plugin attempts a write during verification or preview.
 * A bounded, redirect-free client is separate from credential-free public proof requests. */
export function cloudflareHost(transport: ShippingTransport | undefined, signal: AbortSignal,
  approval?: { appId: string; plan: CloudflarePlan; revalidate(): Promise<void> },
  trackClient: (client: HttpClientPort) => HttpClientPort = client => client) {
  const http = trackClient(transport?.http ?? createHttpClient({ ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/Ship',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 0,
      connectTimeoutMs: 10_000, maxResponseBytes: 512 * 1024, maxDecompressedBytes: 512 * 1024 } }));
  const kit = createDeployHostKit({
    now: Date.now, sleep: async () => {},
    createSigV4Client: () => { throw new Error('Pages does not use SigV4.'); },
    createReachability: () => { throw new Error('Pages requires an independent production proof.'); },
    async fetchFn(input, init = {}) {
      const url = new URL(String(input));
      if (url.origin !== 'https://api.cloudflare.com' || !url.pathname.startsWith('/client/v4/') ||
          url.username || url.password || init.redirect !== 'error') return refusePages('Unexpected Cloudflare destination.');
      const active = init.signal ? AbortSignal.any([signal, init.signal]) : signal;
      active.throwIfAborted();
      const fake = transport?.cloudflareFixture;
      if (url.pathname.endsWith('/upload-token')) {
        if (!fake || !approval) return refusePages(unavailable);
        await approval.revalidate();
        active.throwIfAborted();
      }
      if (init.method !== 'GET') {
        if (!fake || !approval || init.method !== 'POST') return refusePages(unavailable);
        await approval.revalidate();
        active.throwIfAborted();
        return fake.fetch(url.href, { ...init, signal: active }, { appId: approval.appId, plan: approval.plan });
      }
      if (fake) return fake.fetch(url.href, { ...init, signal: active }, approval && { appId: approval.appId, plan: approval.plan });
      if (!/^\/client\/v4\/(?:user\/tokens\/verify|accounts\/[a-f0-9]{32}\/(?:tokens\/verify|pages\/projects))$/.test(url.pathname)) {
        return refusePages(unavailable);
      }
      return guardedFetch({ client: http, url: url.href, timeoutMs: 10_000 },
        { method: 'GET', headers: init.headers, redirect: 'error', signal: active });
    },
  });
  // A successful upload is not a production proof, even if an old deployment answers a GET.
  return { ...kit, waitForReachableDeploymentUrl: async () => ({
    status: 'link-delayed' as const, url: '', statusMessage: 'Uploaded, not verified live.',
  }) };
}

export async function saveCloudflareCredential(appId: string, input: Record<string, unknown>, signal: AbortSignal,
  secrets: CloudflareSecrets, transport?: ShippingTransport, reporter?: Pick<ErrorReporter, 'record'>,
  trackClient?: (client: HttpClientPort) => HttpClientPort) {
  const { accountId, project, revision } = input;
  if (!validAccount(accountId) || !validProject(project) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    return refusePages('Enter a Cloudflare account ID and a lowercase project name of up to 63 letters, digits or hyphens.');
  }
  const stored = await secrets.resolveForTool({ appId, name: 'CLOUDFLARE_API_TOKEN' });
  if (!stored) return refusePages('Add your Cloudflare API token on the Secrets page first.');
  let token: string;
  try { token = normalizeCredentialToken({ value: stored.value, hosted: true }); }
  catch { return refusePages('Enter a Cloudflare API token.'); }
  const module = (await pagesRegistry(appId)).get(cloudflareTarget)?.module;
  const kit = cloudflareHost(transport, signal, undefined, trackClient);
  const verified = await module?.verifyCredential?.({ credential: { token, accountId }, kit }).catch((error: unknown) => {
    // Record a fixed message: the thrown error can quote the request or the vendor's response.
    if (!signal.aborted) reporter?.record({ error: new Error('Cloudflare token verification failed.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code, status: (error as { status?: number }).status } }), step: 'Verify Cloudflare token', operation: 'jenzi.shipping' });
    return undefined;
  });
  if (!verified?.ok) return refusePages('Could not verify the Cloudflare token. Check account access in Secrets.');
  // A user token can verify even when it cannot access this particular account.
  await projectAction(appId, { accountId, project }, token, signal, transport, reporter, trackClient);
  signal.throwIfAborted();
  return secrets.saveCloudflare(appId, stored.id, { accountId, project, revision }, signal);
}

/** The shipped preview reads up to 11 pages of 10 projects and refuses incomplete inventory.
 * @complexity At most 110 entries, with an aggregate timeout in addition to each request's deadline. */
async function projectAction(appId: string, connection: Pick<CloudflareConnection, 'accountId' | 'project'>, token: string,
  signal: AbortSignal, transport?: ShippingTransport, reporter?: Pick<ErrorReporter, 'record'>,
  trackClient?: (client: HttpClientPort) => HttpClientPort) {
  const { accountId, project } = connection;
  const registry = await pagesRegistry(appId);
  const config = { target: cloudflareTarget, resourceName: project };
  const checked = planStaticPublish({ registry, config });
  if (!checked.ok) return refusePages('Cloudflare Pages is unavailable.');
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
  const preview = await checked.target.module.preview?.({ config, credential: { accountId, token },
    kit: cloudflareHost(transport, bounded, undefined, trackClient), projectName: project }).catch((error: unknown) => {
    if (!signal.aborted) reporter?.record({ error: new Error('Cloudflare project inventory failed.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code, status: (error as { status?: number }).status } }), step: 'Read Cloudflare projects', operation: 'jenzi.shipping' });
    return undefined;
  });
  if (!preview || preview.resourceName !== project || preview.targetId !== cloudflareTarget || preview.hostingChanges.length !== 1) {
    return refusePages('Could not verify the Cloudflare project inventory.');
  }
  const change = preview.hostingChanges[0];
  if (change?.resourceName !== project || change.targetId !== cloudflareTarget ||
      (change.action !== 'create' && change.action !== 'update')) return refusePages('Unexpected Cloudflare project.');
  return change.action;
}

/** A matching name in the selected account never transfers ownership. */
export async function inspectPages(appId: string, connection: CloudflareConnection, token: string,
  signal: AbortSignal, transport?: ShippingTransport, reporter?: Pick<ErrorReporter, 'record'>,
  trackClient?: (client: HttpClientPort) => HttpClientPort) {
  const action = await projectAction(appId, connection, token, signal, transport, reporter, trackClient);
  const remote = transport?.cloudflareFixture?.inspect(connection.accountId, connection.project);
  if (action === 'create' && !remote) return undefined;
  if (action !== 'update' || remote?.appId !== appId || remote.branch !== 'main') {
    return refusePages('This project is not verified as owned by this app. Choose a new project.');
  }
  return remote;
}
