import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ToolInputError } from '@jini-ai/core';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';
import { cloudflareTarget, pagesRegistry, saveCloudflareCredential, type CloudflareSecrets } from './cloudflare.ts';
import { maxCompiledPageBytes, type SavedWeb } from './pages-artifact.ts';
import { createPagesPublisher } from './publish.ts';
import type { CloudflareStatus, SourcePushReceipt } from '../receipt.ts';
import { createShippingGitHub, shippingProviders, slot, type ProviderId, type ShippingTransport } from './github.ts';
import { packageSource, sourceInventory, sourceStem } from './artifacts.ts';
import { DEFAULT_MAX_TOTAL_PLANS, SiteBackupPlanStore, SiteBackupPushJobs, formatByteSize, type BackupPushResult } from './store.ts';

const targetField = { type: 'string', enum: ['cloudflare-pages'], description: 'Set for Cloudflare Pages. Omit for GitHub Pages.' } as const;
export const shippingCapabilities = {
  'shipping.connect': {
    description:
      'Open the secure GitHub or Cloudflare Pages connection form for this app so the owner can save tokens and target repositories.\n' +
      'Use when: the user wants to connect GitHub, GitHub Pages, or Cloudflare Pages for this app, or needs to add or update shipping credentials.\n' +
      'Don\'t use when: listing existing connections without editing them — use shipping.connections instead; testing a saved GitHub connection — use shipping.verify instead; opening the Secrets page — use apps.open with page "secrets" instead.\n' +
      'Arguments: None (the app comes from the active workspace; never request a token in chat).\n' +
      'Returns: { href } with the local path to this app’s secure connection form.\n' +
      'Side effects: None; returns a link only and does not read, store, or change credentials or remote repositories.\n' +
      'Fails when: the workspace app cannot be resolved (ToolInputError) or an unsupported target argument is passed (ToolInputError).\n' +
      'Keywords: connect GitHub source control, connect Cloudflare Pages, shipping credentials. Example requests: "Connect this app to GitHub"; "Set up Cloudflare Pages publishing for my app".',
    risk: 'write', properties: {},
  },
  'shipping.connections': {
    description:
      'List the selected app’s saved GitHub source and GitHub Pages connections without exposing secret token values.\n' +
      'Use when: the user asks which GitHub repositories or shipping connections are configured for this app.\n' +
      'Don\'t use when: testing whether a saved GitHub token and repository still work remotely — use shipping.verify instead; adding or changing credentials — use shipping.connect instead; listing raw secret names — use secrets.list instead.\n' +
      'Arguments: None (the app comes from the active workspace).\n' +
      'Returns: { credentials } where each entry contains { id, providerId, repository, account, savedAt, label, configured, isDefault, createdAt, updatedAt } without secret tokens.\n' +
      'Side effects: None; read-only and makes no network requests.\n' +
      'Fails when: the workspace app cannot be resolved (ToolInputError) or an unsupported target argument is passed (ToolInputError).\n' +
      'Keywords: github connections, shipping setup, connected repos. Example requests: "Which GitHub repos are linked to this app?"; "Show my saved shipping connections".',
    risk: 'read', properties: {},
  },
  'shipping.verify': {
    description:
      'Verify a saved GitHub source or GitHub Pages connection and its repository write permissions against GitHub without making changes.\n' +
      'Use when: the user wants to test whether a saved GitHub or GitHub Pages token and repository still have valid access before pushing or publishing.\n' +
      'Don\'t use when: listing saved connections offline — use shipping.connections instead; entering or updating tokens — use shipping.connect instead; reviewing files for a push — use shipping.push_plan instead.\n' +
      'Arguments: providerId (required string: "github" for source backup or "github-pages" for Pages publishing).\n' +
      'Returns: { verified: true, providerId, account, repository } plus an optional warning string when repository visibility differs from the expected private/public default.\n' +
      'Side effects: None; performs read-only GitHub API GET requests and changes no local or remote state.\n' +
      'Fails when: providerId is not "github" or "github-pages" (ToolInputError), no saved connection or GitHub token exists in Secrets (ToolInputError), GitHub cannot verify the token or Contents write permission (ToolInputError), or an unsupported target argument is passed (ToolInputError).\n' +
      'Keywords: verify github, test repo connection, check github token. Example requests: "Test my GitHub connection"; "Check if my GitHub Pages repo access still works".',
    risk: 'read',
    properties: { providerId: { type: 'string', enum: ['github', 'github-pages'] } }, required: ['providerId'],
  },
  'shipping.download': {
    description:
      'Package the app’s saved source into a ZIP archive and return an owner-only temporary download link.\n' +
      'Use when: the user asks to download or export their app’s source code as a ZIP file.\n' +
      'Don\'t use when: pushing source to a private GitHub repository — use shipping.push_plan and shipping.push instead; publishing a live web build — use shipping.publish_plan and shipping.publish instead.\n' +
      'Arguments: webOnly (optional boolean; omit or false to include full saved web and mobile source, which linked templates require; set true for a standalone React web export).\n' +
      'Returns: { url, revision, filename, expiresAt, skipped } with a single-use owner link valid for up to 5 minutes. Older links can expire sooner when the download store fills.\n' +
      'Side effects: Saves a temporary 5-minute in-memory ZIP download record for the owner; does not modify project files or external services.\n' +
      'Fails when: webOnly is not a boolean (ToolInputError), the app or source cannot be read (ToolInputError), an unsupported target argument is passed (ToolInputError), or the request is aborted.\n' +
      'Keywords: download zip, export source code, backup archive. Example requests: "Download my app as a ZIP"; "Export just the web version of my app".',
    risk: 'read', properties: { webOnly: { type: 'boolean' } },
  },
  'shipping.publish_plan': {
    description:
      'Review the saved web build and Pages destination and create a short-lived publish plan without deploying anything.\n' +
      'Use when: preparing to publish the app to GitHub Pages or Cloudflare Pages so the owner can review the build digest, revision, and target URL before running shipping.publish.\n' +
      'Don\'t use when: executing the deployment — use shipping.publish instead; checking whether a site is live — use shipping.publish_status instead; planning a private GitHub source backup — use shipping.push_plan instead.\n' +
      'Arguments: target (optional string; omit for GitHub Pages, or set "cloudflare-pages" for Cloudflare Pages).\n' +
      'Returns: For GitHub Pages: { planId, repository, revision, tip, digest, url }. For Cloudflare Pages: { planId, target, accountId, project, url, revision, digest, sourceDigest, dependencyDigest, credentialRevision, branch, projectId, production, latestDeployment, effect, writable }. Pass planId to shipping.publish.\n' +
      'Side effects: Stores a 5-minute in-memory publish plan bound to the current window and app; performs only read-only provider checks and no remote writes.\n' +
      'Fails when: target is unsupported (ToolInputError), no verified GitHub Pages or Cloudflare Pages connection is saved in Secrets (ToolInputError), no compiled web build up to 8 MiB exists (ToolInputError), gh-pages is missing or misconfigured (ToolInputError), a prior Cloudflare publish needs reconciliation or project ownership is unverified (ToolInputError), or credentials changed (ToolInputError with SHIP_PLAN_STALE).\n' +
      'Keywords: plan publish, preview deployment, publish this app at a public URL. Example requests: "Prepare to publish my web app to GitHub Pages"; "Review my Cloudflare Pages deployment plan".',
    risk: 'read', properties: { target: targetField },
  },
  'shipping.publish': {
    description:
      'Ask for separate owner approval in the current window and publish the exact reviewed Pages build once.\n' +
      'Use when: the user confirms deploying a web build after shipping.publish_plan has returned a fresh planId.\n' +
      'Don\'t use when: reviewing a build before approval — use shipping.publish_plan instead; checking if a deployment is live — use shipping.publish_status instead; pushing full source to a private GitHub repo — use shipping.push instead.\n' +
      'Arguments: planId (required string UUID from shipping.publish_plan in this same window); target (optional string; omit for GitHub Pages, or set "cloudflare-pages" for Cloudflare Pages).\n' +
      'Returns: For GitHub Pages: { published, live, revision?, commit?, url? } (or { published: false, live: false } if declined). For Cloudflare Pages: { target, phase, published, live, requestId?, revision?, digest?, deploymentId?, url? } (phase "cancelled" if declined).\n' +
      'Side effects: Consumes the single-use planId, prompts the owner with a confirmation card, and on approval updates the public gh-pages branch (enabling GitHub Pages if needed) or runs the Cloudflare Pages deployment.\n' +
      'Fails when: planId is missing, invalid, expired, consumed, or from another window (ToolInputError; SHIP_PLAN_STALE on Cloudflare), no owner confirmation channel exists (ToolInputError), another publish is already running (ToolInputError), source, credentials, or remote branch changed since planning (ToolInputError / SHIP_PLAN_STALE), or the request is aborted.\n' +
      'Keywords: publish website, deploy pages, go live. Example requests: "Publish my web app to GitHub Pages now"; "Deploy the reviewed site to Cloudflare Pages".',
    risk: 'write',
    properties: { target: targetField, planId: { type: 'string' } }, required: ['planId'], inputExample: { planId: 'plan-example' },
  },
  'shipping.publish_status': {
    description:
      'Check Pages deployment proof and verify whether the published site is serving the expected build live.\n' +
      'Use when: the user asks if their GitHub Pages or Cloudflare Pages deployment is live, still running, or what its verified public URL is.\n' +
      'Don\'t use when: creating a new publish plan — use shipping.publish_plan instead; starting a deployment — use shipping.publish instead; testing GitHub credentials — use shipping.verify instead.\n' +
      'Arguments: target (optional string; omit for GitHub Pages, or set "cloudflare-pages" for Cloudflare Pages); requestId (optional string UUID on Cloudflare Pages to inspect a specific planId).\n' +
      'Returns: For GitHub Pages: { published, live, revision?, commit?, url? } (only live: true proves the live site matches the deployed digest). For Cloudflare Pages: { target, phase, published, live, requestId?, revision?, digest?, deploymentId?, url? } where phase is "none", "running", "uploaded", "live", "probe-failed", or "reconcile".\n' +
      'Side effects: Makes read-only provider and public page GET probes; may reconcile a pending Cloudflare deployment record and update the app header’s verified live URL cache.\n' +
      'Fails when: target is unsupported (ToolInputError), requestId is not a valid UUID on Cloudflare (ToolInputError with SHIP_PLAN_STALE), no GitHub Pages connection is saved when checking a recorded GitHub publish (ToolInputError), or the request is aborted.\n' +
      'Keywords: deployment status, check live site, pages status. Example requests: "Is my published app live yet?"; "Check the status of my Cloudflare Pages deployment".',
    risk: 'read', properties: { target: targetField, requestId: { type: 'string' } },
  },
  'shipping.push_plan': {
    description:
      'Review all saved app source (shared, web, and mobile) against the connected private GitHub repository and create a push plan without writing to GitHub.\n' +
      'Use when: preparing to back up or push the app’s source files to its private GitHub repository before running shipping.push.\n' +
      'Don\'t use when: executing the push — use shipping.push instead; planning a public Pages deployment — use shipping.publish_plan instead; downloading a local ZIP — use shipping.download instead.\n' +
      'Arguments: repo (optional string in owner/name form; must match the saved GitHub source connection if supplied); branch (optional string; must match the repository’s existing default branch if supplied).\n' +
      'Returns: { planned: true, planId, repository, folder, branch, tip, empty, revision, digest, folderExists, fileCount, totalSize, skipped }. Pass planId to shipping.push.\n' +
      'Side effects: Saves a 5-minute in-memory push plan bound to the current window and app; performs only read-only GitHub inspection GETs and never writes to GitHub.\n' +
      'Fails when: no verified GitHub source connection or GITHUB_TOKEN is saved in Secrets (ToolInputError), repo or branch does not match the saved repository or default branch (ToolInputError), the repo is missing, not private, or lacks push permission (ToolInputError), the target folder is a file or unrelated folder without a Jenzi manifest (ToolInputError), or an unsupported target argument is passed (ToolInputError).\n' +
      'Keywords: plan github push, review source backup, prepare repo push. Example requests: "Prepare a source push to my private GitHub repo"; "Review what files will be backed up to GitHub".',
    risk: 'read',
    properties: { repo: { type: 'string', description: 'Optional saved repository in owner/name form.' }, branch: { type: 'string' } },
  },
  'shipping.push': {
    description:
      'Ask the owner to approve an exact reviewed source push plan in the current window and commit the app source to the private GitHub repository once.\n' +
      'Use when: the user confirms pushing the app’s saved source after shipping.push_plan has produced a fresh planId.\n' +
      'Don\'t use when: reviewing files before approval — use shipping.push_plan instead; publishing a web build publicly — use shipping.publish instead; exporting a local ZIP — use shipping.download instead.\n' +
      'Arguments: planId (required string UUID from shipping.push_plan in this same window). Never pass credentials or approval flags.\n' +
      'Returns: The GitHub commit receipt ({ repository, branch, commitSha, commitUrl, ... }), or { pushed: false, message } if the owner declines approval.\n' +
      'Side effects: Consumes the single-use planId, prompts the owner with an approval card, and on approval commits the reviewed source files into jenzi-<appId> on the default branch (creating an initial README.md first if the repository is empty) without force-pushing or publishing to Pages.\n' +
      'Fails when: no owner confirmation channel exists (ToolInputError), planId is missing, invalid, expired, consumed, or from another window (ToolInputError), extra arguments are passed (ToolInputError), the connection, source files, dependency pins, or remote branch changed since planning (ToolInputError), GitHub upload/commit fails or times out after 180s (ToolInputError), or the request is aborted.\n' +
      'Keywords: push to github, backup source code, commit app to repo. Example requests: "Push my app source to GitHub now"; "Back up these files to my private repo".',
    risk: 'write',
    properties: { planId: { type: 'string' } }, required: ['planId'], inputExample: { planId: 'plan-example' },
  },
} as const;

export const isShippingTool = (tool: unknown): tool is keyof typeof shippingCapabilities =>
  typeof tool === 'string' && Object.hasOwn(shippingCapabilities, tool);

type ShippingTool = keyof typeof shippingCapabilities;
type OwnerShippingTool = 'shipping.cloudflare_connection' | 'shipping.cloudflare_save' | 'shipping.credential_save' | 'shipping.providers';

type Approval = Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure' | 'danger'> & {
  binding?: Readonly<Record<string, string | number>>;
};
export type ApprovalScope = { windowId?: string; onConfirm?: (card: Approval) => Promise<'confirm' | 'deny'> };
type CredentialDetails = { providerId: ProviderId; repository: string; account: string; savedAt: string };
type SavedConnection = CredentialDetails & { id: string };
export type ShippingPorts = {
  location(id: string): string;
  ownerId: string;
  transport?: ShippingTransport;
  reporter?: Pick<ErrorReporter, 'record'>;
  trackClient?: (client: HttpClientPort) => HttpClientPort;
  resolveApp(value: unknown, purpose?: 'github-source' | 'source-zip'): Promise<{ id: string; name: string }>;
  readSource(id: string, signal: AbortSignal, publish?: boolean | 'assets' | 'github-source' | 'source-zip',
    download?: { title: string; stem: string }): Promise<SavedWeb & { generatedCi?: boolean }>;
  importedOmission?: (files: Record<string, string>, paths: ReadonlySet<string>, included: ReadonlySet<string>) => Promise<string | undefined>;
  windowBinding(windowId: unknown): string;
  isId(value: unknown): value is string;
  connectionPath(appId: string): string;
  downloadPath(appId: string, planId: string): string;
  secrets: CloudflareSecrets & {
    shippingRows(appId: string): Promise<SavedConnection[]>;
    openShipping(appId: string, id: string, providerId: ProviderId): Promise<SavedConnection | undefined>;
    saveShipping(appId: string, id: string | undefined, secretId: string, credential: CredentialDetails, signal: AbortSignal): Promise<SavedConnection>;
  };
};

type OpenedBackup = Awaited<ReturnType<ReturnType<typeof createShippingGitHub>['backup']>>;
type ReviewedPush = {
  inventory: ReturnType<typeof sourceInventory>;
  repository: string;
  credentialId: string;
  secretId: string;
  savedAt: string;
  folder: string;
  remote: Awaited<ReturnType<OpenedBackup['inspect']>>;
};
const refuse = (message: string): never => { throw new ToolInputError({ message }); };
const missingToken = 'Add your GitHub token on the Secrets page first.';
export function createShippingOperations(ports: ShippingPorts) {
  const { ownerId, transport, resolveApp, readSource, windowBinding, isId, connectionPath, downloadPath } = ports;
  const { secrets } = ports;
  async function githubSecret(appId: string, providerId: ProviderId) {
    const name = providerId === 'github-pages' ? 'GITHUB_PAGES_TOKEN' : 'GITHUB_TOKEN';
    return await secrets.resolveForTool({ appId, name }) ?? refuse(missingToken);
  }
  async function openGitHub(appId: string, id: string, providerId: ProviderId) {
    const connection = await secrets.openShipping(appId, id, providerId);
    if (!connection) return undefined;
    const secret = await githubSecret(appId, providerId);
    return { connection, token: secret.value.trim(), secretId: secret.id };
  }
  const github = createShippingGitHub(transport, ports.reporter, ports.trackClient);
  // Tabs and chat share one owner. Let their ZIP links share the full download capacity.
  const files = new SiteBackupPlanStore<{ archive: File }>({}, { ttlMs: 5 * 60_000, maxPlans: DEFAULT_MAX_TOTAL_PLANS });
  const pushes = new SiteBackupPlanStore<ReviewedPush>({}, { ttlMs: 5 * 60_000 });
  const jobs = new SiteBackupPushJobs<BackupPushResult>({});
  const receipts = new Map<string, SourcePushReceipt>();
  const receiptEvents = new EventEmitter();
  // Mirror only verified links for the app header. Opening the workspace must never call a provider.
  const published = new Map<string, Map<string, string>>();
  function recordProof(id: string, target: string, result: { live: boolean; url?: string }) {
    const links = published.get(id) ?? new Map<string, string>();
    if (result.live && result.url?.startsWith('https://')) links.set(target, result.url);
    else links.delete(target);
    published.delete(id);
    if (links.size) published.set(id, links);
    if (published.size > 128) published.delete(published.keys().next().value!);
    receiptEvents.emit('published-' + id, [...links.values()]);
  }
  const pages = createPagesPublisher(ports, (id, result) => {
    recordProof(id, cloudflareTarget, result);
    receiptEvents.emit('pages-' + id, result);
  });
  const receiptKey = (appId: string, principalId: string) => JSON.stringify([appId, principalId]);
  function watchReceipt(appId: string, principalId: string, receive: (receipt: SourcePushReceipt | null) => void,
    receivePages: (receipt: CloudflareStatus) => void, receivePublished?: (urls: string[]) => void) {
    const key = receiptKey(appId, principalId);
    receive(receipts.get(key) ?? null);
    receiptEvents.on(key, receive);
    receiptEvents.on('pages-' + appId, receivePages);
    if (receivePublished) {
      receivePublished([...(published.get(appId)?.values() ?? [])]);
      receiptEvents.on('published-' + appId, receivePublished);
    }
    return () => {
      receiptEvents.off(key, receive);
      receiptEvents.off('pages-' + appId, receivePages);
      if (receivePublished) receiptEvents.off('published-' + appId, receivePublished);
    };
  }
  async function checkOmissions(files: Record<string, string>, skipped: { path: string; reason: string }[], included: ReadonlySet<string>) {
    if (!skipped.length) return;
    const path = await ports.importedOmission?.(files, new Set(skipped.map(file => file.path)), included);
    if (!path) return;
    const reason = skipped.find(file => file.path === path)?.reason;
    return refuse(`Rename ${path} to a portable, non-credential name and update its import before exporting. ${reason ?? ''}`);
  }
  async function inventory(id: string, signal: AbortSignal) {
    const saved = await readSource(id, signal, 'github-source');
    const source = sourceInventory(saved.files, id, saved.revision, saved.assetBytes, saved.assetMetadata, saved.skipped ?? []);
    await checkOmissions(saved.files, source.skipped, new Set(source.files.map(({ path }) => path)));
    return source;
  }
  async function planPush(id: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    const principalId = windowBinding(scope ? scope.windowId : input.windowId);
    const saved = (await secrets.shippingRows(id)).find(row => row.providerId === 'github');
    const credential = saved && await openGitHub(id, saved.id, 'github');
    if (!credential) return refuse('Save a verified GitHub source connection in Secrets first.');
    const { connection, token } = credential;
    if (input.repo !== undefined && (typeof input.repo !== 'string' || input.repo.trim().toLowerCase() !== connection.repository)) {
      return refuse('Use the private repository saved in the GitHub source connection.');
    }
    const folder = 'jenzi-' + id;
    const backup = await github.backup({ repository: connection.repository, token, folder, appId: id, signal });
    const remote = await backup.inspect();
    if (input.branch !== undefined && input.branch !== remote.branch) return refuse('Jenzi uses the existing default branch.');
    await backup.assertOwnedFolder(remote);
    const source = await inventory(id, signal);
    signal.throwIfAborted();
    const plan = pushes.save({ principalId, workspaceId: id, content: Object.freeze({
      inventory: source, repository: connection.repository, credentialId: connection.id, secretId: credential.secretId, savedAt: connection.savedAt,
      folder, remote: Object.freeze(remote),
    }) });
    return { planned: true as const, planId: plan.planId, repository: plan.repository, folder, branch: remote.branch,
      tip: remote.parentCommitSha, empty: remote.empty, revision: source.revision, digest: source.digest,
      folderExists: remote.folderExists, fileCount: source.files.length + 1,
      totalSize: formatByteSize({ bytes: source.bytesTotal + Buffer.byteLength(source.manifest) }), skipped: source.skipped };
  }

  async function push(id: string, name: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    if (!scope?.onConfirm) return refuse('A source push needs its own owner approval card.');
    const principalId = windowBinding(scope.windowId);
    if (!isId(input.planId) ||
        Object.keys(input).some(key => key !== 'id' && key !== 'planId' && key !== 'windowId')) {
      return refuse('Use only a fresh source push plan.');
    }
    const key = { planId: input.planId, principalId, workspaceId: id };
    const record = pushes.take(key);
    if (!record.ok) return refuse('This source push plan is no longer active in this window. Plan again.');
    const plan = record.plan;
    const binding = { action: 'source-push', planId: plan.planId, app: id, repository: plan.repository,
      folder: plan.folder, credential: plan.credentialId, secretId: plan.secretId, savedAt: plan.savedAt, revision: plan.inventory.revision,
      digest: plan.inventory.digest, branch: plan.remote.branch, tip: plan.remote.parentCommitSha };
    const decision = await scope.onConfirm({ title: 'Push this app source to GitHub?', danger: true,
      description: plan.remote.folderExists
        ? 'Replace the app’s source folder in the private repository. This will not publish to Pages.'
        : plan.remote.empty
          ? 'The private repository is empty. Jenzi will first add a small README as its first commit, then commit the reviewed files. This will not publish to Pages.'
          : 'Commit the reviewed files to the existing private repository. This will not publish to Pages.',
      binding, details: [
        { label: 'App', value: name }, { label: 'Repository and branch', value: binding.repository + ' · ' + binding.branch },
        { label: 'Files', value: String(plan.inventory.files.length + 1) },
        ...plan.inventory.skipped.map(({ path, reason }) => ({ label: 'Skipped file', value: path + ' — ' + reason })),
      ], detailDisclosure: { label: 'Details', details: [
        { label: 'Folder', value: binding.folder }, { label: 'Reviewed branch commit', value: binding.tip },
        { label: 'Source revision', value: binding.revision }, { label: 'Source digest', value: binding.digest },
      ] } });
    signal.throwIfAborted();
    if (decision !== 'confirm') return { pushed: false as const, message: 'The owner did not approve the source push.' };
    if (Date.now() >= plan.expiresAtMs) return refuse('This source push plan expired. Plan again.');
    // The plan was consumed before showing the card. This job can only be started by that request.
    const job = jobs.start({ key, progress: { filesDone: 0, bytesDone: 0,
      filesTotal: plan.inventory.files.length, bytesTotal: plan.inventory.bytesTotal },
    run: async ({ signal: jobSignal, progress }) => {
      const active = AbortSignal.any([jobSignal, signal]);
      await resolveApp(id, 'github-source');
      const credential = await openGitHub(id, plan.credentialId, 'github');
      if (!credential || credential.secretId !== plan.secretId || credential.connection.repository !== plan.repository || credential.connection.savedAt !== plan.savedAt) {
        return refuse('The GitHub source connection changed. Plan again.');
      }
      const backup = await github.backup({ repository: plan.repository, token: credential.token, appId: id, folder: plan.folder, signal: active });
      async function recheckSource() {
        const current = await inventory(id, active);
        if (current.digest !== plan.inventory.digest || current.revision !== plan.inventory.revision) {
          return refuse('The saved source or dependency pins changed. Plan again.');
        }
        const slot = (await secrets.shippingRows(id)).find(row => row.id === plan.credentialId);
        if (!slot || slot.savedAt !== plan.savedAt || (await githubSecret(id, 'github')).id !== plan.secretId) return refuse('The GitHub source connection changed. Plan again.');
        active.throwIfAborted();
        return current;
      }
      let remote = await backup.inspect();
      // An empty repository gets its first commit now, after approval, then the app goes in as the second.
      const initialize = plan.remote.empty && remote.empty;
      if (initialize) {
        await recheckSource();
        await backup.seed(remote);
        remote = await backup.inspect();
      }
      if (remote.empty || remote.branch !== plan.remote.branch || (!initialize && (remote.parentCommitSha !== plan.remote.parentCommitSha ||
          remote.baseTreeSha !== plan.remote.baseTreeSha))) {
        return refuse('Nothing was pushed. The GitHub branch changed since you reviewed this push. Review a new plan before pushing.');
      }
      if (remote.folderExists !== plan.remote.folderExists) {
        return refuse('The GitHub target folder changed since you reviewed this push. Review a new plan before pushing.');
      }
      await backup.assertOwnedFolder(remote);
      const current = await recheckSource();
      const result = await backup.commit(remote, plan.inventory, progress);
      const { repository, branch, commitSha, commitUrl } = result;
      const skipped = current.skipped;
      const receipt = { repository, branch, commitSha, commitUrl, revision: plan.inventory.revision, skipped };
      const receiptId = receiptKey(id, principalId);
      // Keep a bounded replay for this window when the app is reopened. The job can publish
      // as soon as GitHub confirms the commit, independently of the assistant's final reply.
      receipts.delete(receiptId);
      receipts.set(receiptId, receipt);
      if (receipts.size > 128) receipts.delete(receipts.keys().next().value!);
      receiptEvents.emit(receiptId, receipt);
      return { ...result, skipped };
    } });
    const outcome = await jobs.wait({ job, signal, budgetMs: 180_000 });
    if (outcome.state === 'done') return outcome.result;
    job.controller.abort();
    return refuse('Jenzi did not receive a source push result. Check the GitHub branch before planning again.');
  }

  type Publication = { repository: string; revision: string; tip: string; digest: string; url: string;
    credentialId: string; secretId: string; savedAt: string };
  const reviews = new SiteBackupPlanStore<Publication>({}, { ttlMs: 5 * 60_000 });
  const deployments = new Map<string, Publication & { commit: string }>();
  const publishing = new Set<string>();
  async function pagesConnection(id: string, signal: AbortSignal) {
    const saved = (await secrets.shippingRows(id)).find(row => row.providerId === 'github-pages');
    const opened = saved && await openGitHub(id, saved.id, 'github-pages');
    if (!opened) return refuse('Save a verified GitHub Pages connection in Secrets first.');
    const { connection, token } = opened;
    return { connection, secretId: opened.secretId, site: await github.pages(connection.repository, token, signal) };
  }
  async function review(id: string, signal: AbortSignal) {
    const { connection, secretId, site } = await pagesConnection(id, signal);
    const tip = await site.inspect();
    const { html, revision } = await readSource(id, signal, true);
    if (!html || Buffer.byteLength(html) > maxCompiledPageBytes) return refuse('Build a web page no larger than 8 MiB first.');
    const digest = createHash('sha256').update(html).digest('hex');
    return { site, html, content: { repository: connection.repository, revision, tip, digest, url: site.url,
      credentialId: connection.id, secretId, savedAt: connection.savedAt } };
  }
  async function publishStatus(id: string, signal: AbortSignal) {
    const last = deployments.get(id);
    if (!last) return { published: false, live: false };
    const { site, connection } = await pagesConnection(id, signal);
    const { revision, commit, url } = last;
    const live = connection.repository === last.repository && await site.live(commit, last.digest);
    if (deployments.get(id) === last) recordProof(id, 'github-pages', { live, url });
    return { published: true, revision, commit, live, ...(live && { url }) };
  }
  async function publish(id: string, name: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    if (!scope?.onConfirm || !isId(input.planId) || Object.keys(input).some(key => !['id', 'planId', 'windowId'].includes(key))) {
      return refuse('Use a fresh Pages plan and approve the separate Pages card.');
    }
    const record = reviews.take({ planId: input.planId, principalId: windowBinding(scope.windowId), workspaceId: id });
    if (!record.ok) return refuse('Plan the Pages publish again in this window.');
    const plan = record.plan;
    const { repository, revision, tip, digest, url, credentialId, secretId, savedAt } = plan;
    const binding = { action: 'publish-pages', app: id, planId: plan.planId, repository, revision, tip, digest, url, credentialId, secretId, savedAt };
    const decision = await scope.onConfirm({ title: 'Publish this web app publicly?',
      description: 'Replace the contents of gh-pages and enable GitHub Pages if needed. Anyone can view the site.',
      details: [{ label: 'App', value: name }, { label: 'Public repository', value: repository + ' · gh-pages' },
        { label: 'Address', value: url }, { label: 'Revision', value: revision }],
      detailDisclosure: { label: 'Details', details: [{ label: 'Current branch commit', value: tip }, { label: 'Web build digest', value: digest }] },
      binding });
    if (decision !== 'confirm') return { published: false, live: false };
    if (publishing.has(repository)) return refuse('A publish is already running for this repository.');
    publishing.add(repository);
    try {
      const { content, html, site } = await review(id, signal);
      if (Date.now() >= plan.expiresAtMs || Object.entries(content).some(([key, value]) => plan[key as keyof Publication] !== value)) {
        return refuse('The Pages plan changed or expired. Review it again.');
      }
      const commit = await site.publish(tip, html);
      recordProof(id, 'github-pages', { live: false });
      deployments.delete(id);
      deployments.set(id, { ...content, commit });
      if (deployments.size > 128) deployments.delete(deployments.keys().next().value!);
      return await publishStatus(id, signal);
    } finally { publishing.delete(repository); }
  }

  async function dispatch(tool: ShippingTool, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    const source = tool === 'shipping.push_plan' || tool === 'shipping.push' || tool === 'shipping.connect' ||
      tool === 'shipping.connections' || (tool === 'shipping.verify' && input.providerId === 'github');
    const fullZip = tool === 'shipping.download' && (input.webOnly === false || input.webOnly === undefined);
    const { id, name } = await resolveApp(input.id, source ? 'github-source' : fullZip ? 'source-zip' : undefined);
    if (input.target !== undefined) {
      if (input.target !== cloudflareTarget) return refuse('Choose a supported Pages target.');
      if (tool === 'shipping.publish_plan') return pages.plan(id, windowBinding(scope ? scope.windowId : input.windowId), signal);
      if (tool === 'shipping.publish') return pages.publish(id, name, input, signal, scope);
      if (tool === 'shipping.publish_status') {
        const result = await pages.status(id, signal, input.requestId);
        if (result.phase !== 'none') recordProof(id, cloudflareTarget, result);
        return result;
      }
      return refuse('This operation does not accept a Pages target.');
    }
    if (tool === 'shipping.publish_plan') {
      const { content } = await review(id, signal);
      const principalId = windowBinding(scope ? scope.windowId : input.windowId);
      const { planId } = reviews.save({ principalId, workspaceId: id, content });
      const { repository, revision, tip, digest, url } = content;
      return { planId, repository, revision, tip, digest, url };
    }
    if (tool === 'shipping.publish') return publish(id, name, input, signal, scope);
    if (tool === 'shipping.publish_status') return publishStatus(id, signal);
    if (tool === 'shipping.push_plan') return planPush(id, input, signal, scope);
    if (tool === 'shipping.push') return push(id, name, input, signal, scope);
    if (tool === 'shipping.connect') return { href: connectionPath(id) };
    if (tool === 'shipping.connections') return { credentials: await connections(id) };
    if (tool === 'shipping.verify') {
      const providerId = slot(input.providerId);
      const saved = (await secrets.shippingRows(id)).find(row => row.providerId === providerId);
      const opened = saved && await openGitHub(id, saved.id, providerId);
      if (!opened) throw new ToolInputError({ message: 'Save a verified GitHub connection in Secrets first.' });
      const { account, repository, warning } = await github.verify(providerId, opened.connection.repository, opened.token);
      return { verified: true as const, providerId, account, repository, ...(warning ? { warning } : {}) };
    }
    if (tool === 'shipping.download') {
      if (input.webOnly !== undefined && typeof input.webOnly !== 'boolean') return refuse('Choose a source ZIP or a web-only ZIP.');
      const stem = sourceStem(name, id);
      const { files: source, revision, assetBytes, skipped: omissions, generatedCi } = await readSource(id, signal, fullZip ? 'source-zip' : false, { title: name, stem });
      const { archive, skipped } = await packageSource(source, stem + (input.webOnly ? '-web' : ''), assetBytes, omissions,
        (omitted, included) => checkOmissions(source, omitted, included), generatedCi);
      signal.throwIfAborted();
      const record = files.save({ principalId: ownerId, workspaceId: id, content: { archive } });
      const url = downloadPath(id, record.planId);
      return { url, revision, filename: archive.name, skipped, expiresAt: new Date(record.expiresAtMs).toISOString() };
    }
    return refuse('Unknown shipping operation.');
  }
  async function connections(id: string) {
    return (await secrets.shippingRows(id)).map(summary);
  }
  function summary(row: Awaited<ReturnType<typeof secrets.shippingRows>>[number]) {
    return { ...row, label: row.providerId === 'github' ? 'GitHub source' : 'GitHub Pages',
      configured: true as const, isDefault: true, createdAt: row.savedAt, updatedAt: row.savedAt };
  }
  async function ownerDispatch(tool: OwnerShippingTool, input: Record<string, unknown>, signal: AbortSignal) {
    const source = tool === 'shipping.providers' || (tool === 'shipping.credential_save' && input.providerId === 'github');
    const { id } = await resolveApp(input.id, source ? 'github-source' : undefined);
    if (tool === 'shipping.cloudflare_connection') {
      const registry = await pagesRegistry(id);
      return { targets: registry.list().map(({ descriptor }) => ({ id: descriptor.id, label: descriptor.label })),
        connection: await secrets.cloudflareConnection(id), writable: Boolean(transport?.cloudflareFixture) };
    }
    if (tool === 'shipping.cloudflare_save') return saveCloudflareCredential(id, input, signal, secrets, transport, ports.reporter, ports.trackClient);
    if (tool === 'shipping.providers') return { providers: shippingProviders, switchedOff: [], refusals: [] };
    const providerId = slot(input.providerId);
    const expectedId = isId(input.credentialId) ? input.credentialId : undefined;
    const current = (await secrets.shippingRows(id)).find(row => row.providerId === providerId);
    if (current?.id !== expectedId) throw new ToolInputError({ message: 'The saved connection changed. Reopen Secrets and try again.' });
    const selected = await githubSecret(id, providerId);
    const { token: _token, warning, ...verified } = await github.verify(providerId, input.repository, selected.value);
    signal.throwIfAborted();
    const saved = summary(await secrets.saveShipping(id, expectedId, selected.id, { ...verified, savedAt: new Date().toISOString() }, signal));
    return warning ? { ...saved, warning } : saved;
  }
  return {
    dispatch,
    ownerDispatch,
    watchReceipt,
    takeDownload: (id: string, planId: string) => files.take({ planId, principalId: ownerId, workspaceId: id }),
  };
}
