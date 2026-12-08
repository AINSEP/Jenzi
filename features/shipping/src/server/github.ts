import type { HttpClientPort } from '@jini-ai/core/primitives';
import { ToolInputError } from '@jini-ai/core';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { normalizeCredentialToken } from '@jini-ai/platform/secrets/credential-token';
import { createSourceControlProviderKit } from '@jini-ai/devops/source-control/site/provider-kit';
import type { CredentialedRepositoryTarget, SourceControlKitHttpClient, SourceControlProviderModule } from '@jini-ai/devops/source-control/site/provider-module';
import { createDeployHostKit } from '@jini-ai/devops/deploy/site/deploy-targets/host-kit';
import gitManifest from '@jini-ai/agent-plugins/github/jini-source-control.json' with { type: 'json' };
import pagesManifest from '@jini-ai/agent-plugins/github-pages/jini-deploy-targets.json' with { type: 'json' };
import type { AdminSourceControlProviderDescriptor } from '@jini-ai/devops/source-control/react/rules';
import type { DeployTargetModule } from '@jini-ai/devops/deploy/site/deploy-targets/types';
import { uploadPlannedContent } from '@jini-ai/devops/backup/upload';
import { commitBackupPlan, type BackupPushResult } from '@jini-ai/devops/backup/site/push-content';
import type { SiteBackupPushProgress } from '@jini-ai/devops/backup/push-jobs';
import type { BackupRepositoryState } from '@jini-ai/devops/source-control';
import { sourceManifestPath, type sourceInventory } from './artifacts.ts';

export type ProviderId = 'github' | 'github-pages';
export type ShippingTransport = { http: HttpClientPort };
const [git] = gitManifest.providers;
const [pages] = pagesManifest.targets;
const repoField = { name: 'repository', label: 'Repository (owner/name)', required: true };
const secretFields = <Field extends { secret: boolean }>(fields: Field[]) =>
  fields.map(({ secret, ...field }) => ({ ...field, ...(secret ? { secret: true as const } : {}) }));
export const shippingProviders: AdminSourceControlProviderDescriptor[] = [
  { ...git!, label: 'GitHub source', credential: { ...git!.credential,
    help: 'Use a fine-grained token for just this private repository, with Contents set to Read and write.',
    fields: [...secretFields(git!.credential.fields), repoField] } },
  { id: pages!.id, label: pages!.label, credential: { ...pages!.credential, tokenField: 'token',
    help: 'Use a different fine-grained token for the public Pages repository, with Contents and Pages read/write access.',
    fields: [...secretFields(pages!.credential.fields), repoField] } },
];
const refuse = (message: string): never => { throw new ToolInputError({ message }); };

export function slot(value: unknown): ProviderId {
  if (value !== 'github' && value !== 'github-pages') return refuse('Choose the GitHub source or GitHub Pages connection.');
  return value;
}

export function createShippingGitHub(transport?: ShippingTransport) {
  const http = transport?.http ?? createHttpClient({ ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/Ship',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 0,
      connectTimeoutMs: 10_000, maxResponseBytes: 4 * 1024 * 1024, maxDecompressedBytes: 4 * 1024 * 1024 } });
  const send: SourceControlKitHttpClient['send'] = (request, options) => {
    if (request.method !== 'GET' || new URL(request.url).origin !== git!.apiOrigin) return Promise.reject(new Error('Shipping egress origin refused.'));
    return http.send({ request }, { ...options, redirect: 'error' });
  };
  const client: HttpClientPort = { send: ({ request }, options) => send(request, options) };
  const fetchFn: typeof fetch = (input, init) => {
    const body = init?.body;
    if (body !== undefined && body !== null && typeof body !== 'string') return Promise.reject(new Error('Shipping request body refused.'));
    return guardedFetch({ client, url: String(input), timeoutMs: 10_000 }, {
      method: init?.method as 'GET' | undefined, headers: init?.headers, body: body ?? undefined, signal: init?.signal ?? undefined,
    });
  };
  const providerKit = (send: SourceControlKitHttpClient['send']) => createSourceControlProviderKit({ host: { describeTransportError: () => ({
    refusal: undefined, logDetail: 'GitHub transport failed.',
  }) } }, { httpClient: { send }, fetchFn, ...(transport ? { sleep: async () => {} } : {}) });

  // The 0.7.8 built-in bundles are JavaScript assets. Keep their public paths visible
  // to the module checker, and use the published DevOps contracts at the load boundary.
  // @ts-expect-error The GitHub source plugin asset has no declaration file.
  const sourceModule: Promise<SourceControlProviderModule> = import('@jini-ai/agent-plugins/github/source-control/github.mjs').then(bundle => bundle.default);
  // @ts-expect-error The GitHub Pages plugin asset has no declaration file.
  const pagesModule = (): Promise<DeployTargetModule> => import('@jini-ai/agent-plugins/github-pages/targets/github-pages.mjs').then(bundle => bundle.default);
  const source = (transport = send) => sourceModule.then(module => module.create({ kit: providerKit(transport) }));
  async function target(repository: unknown, token: string): Promise<CredentialedRepositoryTarget> {
    const [owner, repo, extra] = typeof repository === 'string' && repository.length <= 140 ? repository.trim().toLowerCase().split('/') : [];
    if (!owner || !repo || extra !== undefined || (await sourceModule).validateTarget?.({ owner, repo })) {
      return refuse('Provide a GitHub repository in owner/name form.');
    }
    return { owner, repo, baseUrl: git!.apiOrigin, authorization: 'Bearer ' + token };
  }

  async function verify(providerId: ProviderId, repository: unknown, value: unknown) {
    let token: string;
    try { token = normalizeCredentialToken({ value, hosted: true }); }
    catch { return refuse('Enter a valid fine-grained GitHub access token.'); }
    if (!token.startsWith('github_pat_')) return refuse('Use a fine-grained GitHub access token.');
    const destination = await target(repository, token);
    let account: string | null | undefined;
    try {
      if (providerId === 'github') account = await (await source()).readAccountLabel(token);
      else {
        // Pages ships its own verification operation. No publish-capable target is constructed.
        const module = await pagesModule();
        const host = createDeployHostKit({ fetchFn, now: Date.now, sleep: async () => {},
          createReachability: () => { throw new Error('Reachability is outside credential verification.'); },
          createSigV4Client: () => { throw new Error('Signing is outside GitHub verification.'); },
        });
        const result = await module.verifyCredential?.({ credential: { token }, kit: host });
        account = result?.ok ? result.accountLabel : null;
      }
      if (!account || !/^[a-z\d][a-z\d-]{0,38}$/i.test(account)) return refuse('GitHub could not verify this access token.');
      // The bundled verification checks identity. Check this app's exact repo and visibility too.
      const { owner, repo, baseUrl, authorization } = destination;
      const verified = await send({ method: 'GET', url: baseUrl + '/repos/' + owner + '/' + repo,
        headers: { Authorization: authorization, Accept: 'application/vnd.github+json' }, timeoutMs: 10_000 });
      const data = JSON.parse(verified.bodyText);
      const visibility = providerId === 'github' ? 'private' : 'public';
      if (verified.status !== 200 || data.visibility !== visibility || data.permissions?.push !== true) {
        return refuse('Verify access to the selected ' + visibility + ' repository with Contents write permission.');
      }
    } catch (error) {
      if (error instanceof ToolInputError) throw error;
      return refuse('GitHub credential verification could not finish.');
    }
    return { token, repository: destination.owner + '/' + destination.repo, account, providerId };
  }
  /** The published GitHub provider owns Git Data writes. This port only admits its exact destination. */
  async function backup({ repository, token, folder, appId, signal }: {
    repository: string; token: string; folder: string; appId: string; signal: AbortSignal;
  }) {
    const destination = await target(repository, token);
    const repoPath = '/repos/' + destination.owner + '/' + destination.repo;
    let allowedBranch: string | undefined;
    let refAttempted = false;
    const backupSend: SourceControlKitHttpClient['send'] = async (request, options) => {
      signal.throwIfAborted();
      const url = new URL(request.url);
      const path = url.pathname.slice(repoPath.length);
      if (url.origin !== git!.apiOrigin || !(url.pathname === repoPath || url.pathname.startsWith(repoPath + '/'))) {
        return refuse('GitHub source egress destination refused.');
      }
      if (request.method !== 'GET') {
        const branchPath = allowedBranch?.split('/').map(encodeURIComponent).join('/');
        if (branchPath && request.method === 'PATCH' && path === '/git/refs/heads/' + branchPath && !refAttempted) {
          const body = JSON.parse(Buffer.from(request.body ?? '').toString('utf8'));
          if (body.force !== undefined && body.force !== false) return refuse('Force-push is not allowed.');
          refAttempted = true;
        } else if (!(branchPath && request.method === 'POST' && /^\/git\/(blobs|trees|commits)$/.test(path))) {
          return refuse('Only a non-force update to the approved branch is allowed.');
        }
      }
      return http.send({ request: { ...request, signal } }, { ...options, redirect: 'error' });
    };
    const provider = await source(backupSend);

    async function inspect() {
      const inspected = await provider.inspectBackupRepository({ ...destination, folder });
      if (!inspected.ok) {
        const messages: Record<string, string> = {
          'repo-not-found': 'GitHub could not find the saved repository.',
          'repo-not-private': 'The source repository must be private.',
          'no-push-permission': 'The saved GitHub credential cannot push to this repository.',
          'repo-empty': 'Initialize the private repository on GitHub before planning a push.',
          'branch-not-found': 'The GitHub branch changed or no longer exists.',
          'folder-is-file': 'The GitHub target folder is already occupied.',
        };
        return refuse(messages[inspected.code] ?? 'GitHub could not inspect the saved source repository.');
      }
      const state = inspected.state;
      if (state.htmlUrl.toLowerCase() !== 'https://github.com/' + repository) {
        return refuse('GitHub returned a different source repository URL.');
      }
      return state;
    }

    async function assertOwnedFolder(state: BackupRepositoryState) {
      if (!state.folderExists) return;
      const remote = await backupSend({ method: 'GET', url: git!.apiOrigin + repoPath + '/contents/' + folder + '/' +
        sourceManifestPath + '?ref=' + encodeURIComponent(state.parentCommitSha), timeoutMs: 10_000, maxResponseBytes: 256 * 1024,
        headers: { Authorization: destination.authorization!, Accept: 'application/vnd.github+json' } }, { redirect: 'error' });
      if (remote.status === 200) {
        try {
          const file = JSON.parse(remote.bodyText);
          if (file.type === 'file' && file.encoding === 'base64' && typeof file.content === 'string') {
            const marker = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
            if (marker.format === 'jenzi-source-v1' && marker.appId === appId) return;
          }
        } catch { /* An unreadable marker does not identify a Jenzi source folder. */ }
      }
      return refuse('The target is an unrelated folder. Jenzi did not replace it.');
    }

    async function commit(repositoryState: BackupRepositoryState, inventory: ReturnType<typeof sourceInventory>,
      progress: SiteBackupPushProgress): Promise<BackupPushResult> {
      signal.throwIfAborted();
      allowedBranch = repositoryState.branch;
      const uploaded = await uploadPlannedContent({
        files: inventory.files, signal, progress,
        cancelled: { ok: false, code: 'CANCELLED', message: 'The source push stopped.' },
        async uploadBlob(file) {
          signal.throwIfAborted();
          const result = await provider.uploadBackupBlob(destination, file);
          return result.ok ? { ok: true, blobSha: result.blob.blobSha } : result;
        },
        buildManifest: () => ({ path: sourceManifestPath, content: Buffer.from(inventory.manifest) }),
      }, { inlineTextMaxBytes: provider.backupInlineTextMaxBytes });
      if (!uploaded.ok) return refuse('GitHub could not upload the approved source. The branch was not updated.');
      signal.throwIfAborted();
      const result = await commitBackupPlan({ provider, target: destination, entries: uploaded.entries,
        plan: { owner: destination.owner, repo: destination.repo, folder,
          commitMessage: 'Update Jenzi app source', repository: repositoryState } });
      if (!result.ok) return refuse(result.code === 'diverged'
        ? 'The GitHub branch changed during the push. Nothing was overwritten. Plan again.'
        : 'GitHub did not confirm the source commit. Check the branch before planning again.');
      return result.result;
    }
    return { inspect, assertOwnedFolder, commit };
  }
  return { verify, backup };
}
