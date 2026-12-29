import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { ToolInputError } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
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
export type ShippingTransport = { http: HttpClientPort; cloudflareFixture?: import('./cloudflare.ts').CloudflareFixture };
const [git] = gitManifest.providers;
const [pages] = pagesManifest.targets;
const repoField = { name: 'repository', label: 'Repository (owner/name)', required: true };
const secretFields = <Field extends { secret: boolean }>(fields: Field[]) =>
  fields.map(({ secret, ...field }) => ({ ...field, ...(secret ? { secret: true as const } : {}) }));
export const shippingProviders: AdminSourceControlProviderDescriptor[] = [
  { ...git!, label: 'GitHub source', credential: { ...git!.credential,
    help: 'A fine-grained token for just this repository, with Contents set to Read and write, is safest. A classic token with repo scope also works.',
    fields: [...secretFields(git!.credential.fields), repoField] } },
  { id: pages!.id, label: pages!.label, credential: { ...pages!.credential, tokenField: 'token',
    help: 'A separate fine-grained token for the Pages repository, with Contents and Pages read/write access, is safest. A classic token also works.',
    fields: [...secretFields(pages!.credential.fields), repoField] } },
];
const refuse = (message: string): never => { throw new ToolInputError({ message }); };

export function slot(value: unknown): ProviderId {
  if (value !== 'github' && value !== 'github-pages') return refuse('Choose the GitHub source or GitHub Pages connection.');
  return value;
}

export function createShippingGitHub(transport?: ShippingTransport, reporter?: Pick<ErrorReporter, 'record'>,
  trackClient: (client: HttpClientPort) => HttpClientPort = client => client) {
  const http = trackClient(transport?.http ?? createHttpClient({ ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/Ship',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 0,
      connectTimeoutMs: 10_000, maxResponseBytes: 4 * 1024 * 1024, maxDecompressedBytes: 4 * 1024 * 1024 } }));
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
    // Accept only the literal GitHub host and two unescaped path segments. Never fetch a pasted URL.
    const raw = typeof repository === 'string' && repository.length <= 256 ? repository.trim().toLowerCase() : '';
    const pasted = /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+)\/?$/.exec(raw);
    const slug = pasted ? pasted[1]!.replace(/\.git$/, '') : raw;
    const [owner, repo, extra] = slug.length <= 140 ? slug.split('/') : [];
    if (!owner || !repo || extra !== undefined || (await sourceModule).validateTarget?.({ owner, repo })) {
      return refuse('Provide a GitHub repository in owner/name form.');
    }
    return { owner, repo, baseUrl: git!.apiOrigin, authorization: 'Bearer ' + token };
  }

  async function verify(providerId: ProviderId, repository: unknown, value: unknown) {
    let token: string;
    try { token = normalizeCredentialToken({ value, hosted: true }); }
    catch { return refuse('Enter a valid GitHub access token.'); }
    // GitHub decides what a token may do: classic and fine-grained tokens both pass when GitHub grants push below.
    const destination = await target(repository, token);
    let account: string | null | undefined;
    let warning: string | undefined;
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
      if (verified.status !== 200 || data.permissions?.push !== true) {
        return refuse('Verify access to the selected repository with Contents write permission.');
      }
      // The owner picks the repository; a visibility other than the usual one is their call, so warn, never refuse.
      const visibility = providerId === 'github' ? 'private' : 'public';
      if (typeof data.visibility === 'string' && data.visibility !== visibility) {
        warning = providerId === 'github'
          ? 'This repository is ' + data.visibility + ', so anyone who can see it can read the app source.'
          : 'This repository is ' + data.visibility + '. GitHub Pages may need a public repository on your plan.';
      }
    } catch (error) {
      if (error instanceof ToolInputError) throw error;
      // Record a fixed message: the thrown error can quote the request or GitHub's response.
      reporter?.record({ error: new Error('GitHub credential verification failed.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code, status: (error as { status?: number }).status } }), step: 'Verify GitHub access', operation: 'jenzi.shipping' });
      return refuse('GitHub credential verification could not finish.');
    }
    return { token, repository: destination.owner + '/' + destination.repo, account, providerId, ...(warning ? { warning } : {}) };
  }
  /** The published GitHub provider owns Git Data writes. This port only admits its exact destination. */
  async function backup({ repository, token, folder, appId, signal }: {
    repository: string; token: string; folder: string; appId: string; signal: AbortSignal;
  }) {
    const destination = await target(repository, token);
    const repoPath = '/repos/' + destination.owner + '/' + destination.repo;
    let allowedBranch: string | undefined;
    let refAttempted = false;
    // The only other write: one README creating the first commit of an empty repository, armed by seed().
    let seedArmed = false;
    const backupSend: SourceControlKitHttpClient['send'] = async (request, options) => {
      signal.throwIfAborted();
      const url = new URL(request.url);
      const path = url.pathname.slice(repoPath.length);
      if (url.origin !== git!.apiOrigin || !(url.pathname === repoPath || url.pathname.startsWith(repoPath + '/'))) {
        return refuse('GitHub source egress destination refused.');
      }
      if (request.method !== 'GET') {
        const branchPath = allowedBranch?.split('/').map(encodeURIComponent).join('/');
        if (seedArmed && request.method === 'PUT' && path === '/contents/README.md') {
          seedArmed = false;
        } else if (branchPath && request.method === 'PATCH' && path === '/git/refs/heads/' + branchPath && !refAttempted) {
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

    /** A repository with no commit: the provider has already checked it is private and writable. */
    async function emptyState() {
      const response = await backupSend({ method: 'GET', url: git!.apiOrigin + repoPath, timeoutMs: 10_000, maxResponseBytes: 256 * 1024,
        headers: { Authorization: destination.authorization!, Accept: 'application/vnd.github+json' } }, { redirect: 'error' });
      const data = response.status === 200 ? JSON.parse(response.bodyText) : {};
      if (typeof data.default_branch !== 'string' || typeof data.html_url !== 'string') {
        return refuse('GitHub could not inspect the saved source repository.');
      }
      if (data.html_url.toLowerCase() !== 'https://github.com/' + repository) {
        return refuse('GitHub returned a different source repository URL.');
      }
      return { empty: true as const, branch: data.default_branch, parentCommitSha: '', baseTreeSha: '',
        htmlUrl: data.html_url as string, folderExists: false };
    }

    async function inspect() {
      const inspected = await provider.inspectBackupRepository({ ...destination, folder });
      if (!inspected.ok && inspected.code === 'repo-empty') return emptyState();
      if (!inspected.ok) {
        const messages: Record<string, string> = {
          'repo-not-found': 'GitHub could not find the saved repository.',
          'repo-not-private': 'The source repository must be private.',
          'no-push-permission': 'The saved GitHub credential cannot push to this repository.',
          'branch-not-found': 'The GitHub branch changed or no longer exists.',
          'folder-is-file': 'The GitHub target folder is already occupied.',
        };
        return refuse(messages[inspected.code] ?? 'GitHub could not inspect the saved source repository.');
      }
      const state = inspected.state;
      if (state.htmlUrl.toLowerCase() !== 'https://github.com/' + repository) {
        return refuse('GitHub returned a different source repository URL.');
      }
      return { ...state, empty: false as const };
    }

    /** The empty repository's first commit: Git's blob and tree APIs refuse an empty repository, so GitHub's contents API makes it. */
    async function seed(state: { empty: boolean }) {
      if (!state.empty) return refuse('The repository already has a commit.');
      signal.throwIfAborted();
      seedArmed = true;
      const response = await backupSend({ method: 'PUT', url: git!.apiOrigin + repoPath + '/contents/README.md', timeoutMs: 15_000,
        headers: { Authorization: destination.authorization!, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Initialize repository', content: Buffer.from('# Jenzi apps\n\nApp sources pushed from Jenzi.\n').toString('base64') }) },
      { redirect: 'error' });
      seedArmed = false;
      if (response.status !== 201) return refuse('GitHub could not create the first commit in the empty repository.');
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
    return { inspect, seed, assertOwnedFolder, commit };
  }
  /** The bundled target writes only the already-reviewed Pages branch. Public probes never carry the token. */
  async function pages(repository: string, token: string, signal: AbortSignal) {
    const { owner, repo, baseUrl, authorization } = await target(repository, token);
    const api = baseUrl + '/repos/' + owner + '/' + repo;
    const domain = owner + '.github.io';
    const url = 'https://' + domain + (repo === domain ? '/' : '/' + repo + '/');
    const read = async (path: string) => {
      signal.throwIfAborted();
      const response = await send({ method: 'GET', url: api + path, headers: { Authorization: authorization,
        Accept: 'application/vnd.github+json' }, timeoutMs: 10_000, signal });
      if (path === '/pages' && response.status !== 200 && response.status !== 404) {
        return refuse('Could not read the GitHub Pages settings.');
      }
      if (response.status !== 200) return null;
      return JSON.parse(response.bodyText);
    };
    const ref = '/git/ref/heads/gh-pages';
    const checkUrl = (raw: string) => {
      const parsed = new URL(raw);
      if (parsed.href !== url) return refuse('Unexpected Pages URL. Use the public repository URL.');
      return parsed;
    };
    const publicPage = (raw: string) => guardedFetch({ client: http, url: checkUrl(raw).href, timeoutMs: 10_000 },
      { signal, redirect: 'error', method: 'GET' });
    return {
      url,
      async inspect() {
        await verify('github-pages', repository, token);
        const tip: unknown = (await read(ref))?.object?.sha;
        if (typeof tip !== 'string' || !/^[a-f0-9]{40}$/.test(tip)) return refuse('Create the gh-pages branch in the public repository first.');
        const site = await read('/pages');
        if (site && (site.source?.branch !== 'gh-pages' || site.source?.path !== '/')) {
          return refuse('Set Pages to the root of the gh-pages branch first.');
        }
        if (site?.html_url) checkUrl(site.html_url);
        return tip;
      },
      async live(commit: string, digest: string) {
        try {
          const build = await read('/pages/builds/latest');
          if (build?.status !== 'built' || build.commit !== commit || (await read(ref))?.object?.sha !== commit) return false;
          const response = await publicPage(url);
          return response.ok && createHash('sha256').update(await response.text()).digest('hex') === digest;
        } catch {
          signal.throwIfAborted();
          return false;
        }
      },
      async publish(tip: string, html: string) {
        let updated = false;
        const kit = createDeployHostKit({
          now: Date.now, sleep: async ({ ms }) => { if (!transport) await delay(ms, undefined, { signal }); },
          createReachability: () => ({ guard: { assertSafeUrl: ({ raw }) => checkUrl(raw) },
            fetch: ({ url }) => publicPage(url), close: async () => {} }),
          createSigV4Client: () => { throw new Error('Pages does not use SigV4.'); },
          async fetchFn(input, init) {
            signal.throwIfAborted();
            const raw = String(input);
            if (!raw.startsWith(api + '/')) return refuse('Unexpected Pages destination.');
            const path = raw.slice(api.length);
            const method = init?.method ?? 'GET';
            const body = init?.body;
            if (body != null && typeof body !== 'string') return refuse('Unexpected Pages request body.');
            const data = body ? JSON.parse(body) : {};
            if (method === 'PATCH' && path === '/git/refs/heads/gh-pages' && !updated && data.force === false) {
              updated = true;
            } else if (method === 'POST' && /^\/git\/(blobs|trees|commits)$/.test(path) && !updated) {
              if (path === '/git/commits' && (data.parents?.length !== 1 || data.parents[0] !== tip)) return refuse('The Pages branch moved. Plan again.');
            } else if (method === 'POST' && path === '/pages' && updated && data.source?.branch === 'gh-pages') {
              // The approval explicitly covers enabling Pages on this repository.
            } else if (method !== 'GET' || ![ref, '/pages', '/pages/builds/latest'].includes(path)) {
              return refuse('Only an existing gh-pages branch may be updated.');
            }
            const response = await guardedFetch({ client: http, url: raw, timeoutMs: 30_000 }, {
              method: method as 'GET' | 'POST' | 'PATCH', headers: init?.headers, body: body ?? undefined,
              signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal, redirect: 'error',
            });
            if (path === ref && (!response.ok || (await response.clone().json()).object?.sha !== tip)) {
              return refuse('The Pages branch moved. Plan again.');
            }
            return response;
          },
        });
        const provider = (await pagesModule()).create({ kit, credential: { token },
          config: { owner, repo, branch: 'gh-pages', requireExistingBranch: true, fastForwardOnly: true } });
        const result = await provider.publish({ projectName: repo, files: [{ file: 'index.html', data: html }] });
        if (!updated || !result.deploymentId || !/^[a-f0-9]{40}$/.test(result.deploymentId)) return refuse('Check the Pages branch before retrying.');
        return result.deploymentId;
      },
    };
  }
  return { verify, backup, pages };
}
