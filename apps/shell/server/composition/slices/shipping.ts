import type { IncomingMessage, ServerResponse } from 'node:http';
import { ToolInputError } from '@jini-ai/core';
import { createShippingGitHub, shippingProviders, slot, type ShippingTransport } from '../../../../../features/shipping/src/github.ts';
import type { createSecrets } from '../../secrets.ts';
import { packageSource, sourceInventory } from '../../../../../features/shipping/src/artifacts.ts';
import { SiteBackupPlanStore, SiteBackupPushJobs, formatByteSize, ShippingInputError, type BackupPushResult } from '../../../../../features/shipping/src/store.ts';
import { appIdPattern, type Operations } from '../../../src/shared/contracts.ts';
import { shippingPath } from '../../../src/shared/shell-pages.ts';
import type { createProjects } from '../../projects.ts';
import type { bindAppBackend } from './app-backend.ts';
import type { AgentToolScope } from '../../project-tools.ts';

export const shippingCapabilities = {
  'shipping.connect': { description: 'Open this app’s secure GitHub connection form. Only the owner can enter credentials there. Never request a token in chat.', risk: 'write', properties: {} },
  'shipping.connections': { description: 'List the selected app’s GitHub connections without secret values.', risk: 'read', properties: {} },
  'shipping.verify': { description: 'Verify a saved connection and its selected repository without changing it.', risk: 'read',
    properties: { providerId: { type: 'string', enum: ['github', 'github-pages'] } }, required: ['providerId'] },
  'shipping.download': { description: 'Make an owner-only link to download this app’s saved runnable React source ZIP.', risk: 'read', properties: {} },
  'shipping.push_plan': { description: 'Review a source push to the saved private GitHub repository and its existing default branch. Never writes to GitHub.', risk: 'read',
    properties: { repo: { type: 'string', description: 'Optional saved repository in owner/name form.' }, branch: { type: 'string' } } },
  'shipping.push': { description: 'Ask the owner to approve this exact plan in the current Jenzi window, then push it once. Never takes credentials or an approval flag.', risk: 'write',
    properties: { planId: { type: 'string' } }, required: ['planId'] },
} as const;

export const isShippingTool = (tool: unknown): tool is keyof typeof shippingCapabilities =>
  typeof tool === 'string' && Object.hasOwn(shippingCapabilities, tool);

type ShippingTool = keyof typeof shippingCapabilities;
type OwnerShippingTool = 'shipping.credential_save' | 'shipping.providers';
export type ShippingDispatchOutput = Operations[Exclude<ShippingTool, 'shipping.push'>]['output']
  | BackupPushResult | { pushed: false; message: string };
export type OwnerShippingOutput = Operations[OwnerShippingTool]['output'];

type ApprovalScope = Pick<AgentToolScope, 'windowId' | 'onConfirm'>;
export interface ShippingSlice {
  dispatch(tool: ShippingTool, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope): Promise<ShippingDispatchOutput>;
  ownerDispatch(tool: OwnerShippingTool, input: Record<string, unknown>, signal: AbortSignal): Promise<OwnerShippingOutput>;
  download(request: IncomingMessage, response: ServerResponse, path: string): Promise<void>;
}

type OpenedBackup = Awaited<ReturnType<ReturnType<typeof createShippingGitHub>['backup']>>;
type ReviewedPush = {
  inventory: ReturnType<typeof sourceInventory>;
  repository: string;
  credentialId: string;
  savedAt: string;
  folder: string;
  remote: Awaited<ReturnType<OpenedBackup['inspect']>>;
};
const refuse = (message: string): never => { throw new ToolInputError({ message }); };

export function bindShipping({ projects, appBackend, origin, ownerId, secrets, transport }: {
  secrets: ReturnType<typeof createSecrets>; transport?: ShippingTransport;
  projects: ReturnType<typeof createProjects>; appBackend: ReturnType<typeof bindAppBackend>; origin: string; ownerId: string;
}): ShippingSlice {
  const github = createShippingGitHub(transport);
  const files = new SiteBackupPlanStore<{ archive: File }>({}, { ttlMs: 5 * 60_000 });
  const pushes = new SiteBackupPlanStore<ReviewedPush>({}, { ttlMs: 5 * 60_000 });
  const jobs = new SiteBackupPushJobs<BackupPushResult>({});
  async function app(value: unknown) {
    if (typeof value !== 'string' || !appIdPattern.test(value)) throw new ToolInputError({ message: 'Choose a React web app to ship.' });
    const found = await projects.summary(value).catch(error => { if (error?.code !== 'ENOENT') throw error; });
    if (!found || found.platform !== 'react' || (await appBackend.status(value)).state !== 'disabled') {
      throw new ToolInputError({ message: 'Shipping is available only for React web apps without a local backend.' });
    }
    return found;
  }
  function windowBinding(windowId: unknown) {
    if (typeof windowId !== 'string' || !appIdPattern.test(windowId)) return refuse('Open this app in the owning Jenzi window.');
    return JSON.stringify([ownerId, windowId]);
  }
  async function inventory(id: string, signal: AbortSignal) {
    const saved = await projects.readShippingSource(id, signal);
    return sourceInventory(saved.files, id, saved.revision);
  }
  async function planPush(id: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    const principalId = windowBinding(scope ? scope.windowId : input.windowId);
    const saved = (await secrets.shippingRows(id)).find(row => row.providerId === 'github');
    const credential = saved && await secrets.openShipping(id, saved.id, 'github');
    if (!credential) return refuse('Save a verified GitHub source connection in Ship first.');
    const { connection, token } = credential;
    if (input.repo !== undefined && (typeof input.repo !== 'string' || input.repo.trim().toLowerCase() !== connection.repository)) {
      return refuse('Use the private repository saved in the GitHub source connection.');
    }
    const folder = 'jenzi-' + id;
    const backup = await github.backup({ repository: connection.repository, token, folder, appId: id, signal });
    const remote = await backup.inspect();
    if (input.branch !== undefined && input.branch !== remote.branch) return refuse('Ship uses the existing default branch.');
    await backup.assertOwnedFolder(remote);
    const source = await inventory(id, signal);
    signal.throwIfAborted();
    const plan = pushes.save({ principalId, workspaceId: id, content: Object.freeze({
      inventory: source, repository: connection.repository, credentialId: connection.id, savedAt: connection.savedAt,
      folder, remote: Object.freeze(remote),
    }) });
    return { planned: true as const, planId: plan.planId, repository: plan.repository, folder, branch: remote.branch,
      tip: remote.parentCommitSha, revision: source.revision, digest: source.digest,
      folderExists: remote.folderExists, fileCount: source.files.length + 1,
      totalSize: formatByteSize({ bytes: source.bytesTotal + Buffer.byteLength(source.manifest) }), skipped: [] };
  }

  async function push(id: string, name: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    if (!scope?.onConfirm) return refuse('A source push needs its own owner approval card.');
    const principalId = windowBinding(scope.windowId);
    if (typeof input.planId !== 'string' || !appIdPattern.test(input.planId) ||
        Object.keys(input).some(key => key !== 'id' && key !== 'planId' && key !== 'windowId')) {
      return refuse('Use only a fresh source push plan.');
    }
    const key = { planId: input.planId, principalId, workspaceId: id };
    const record = pushes.take(key);
    if (!record.ok) return refuse('This source push plan is no longer active in this window. Plan again.');
    const plan = record.plan;
    const binding = { action: 'source-push', planId: plan.planId, app: id, repository: plan.repository,
      folder: plan.folder, credential: plan.credentialId, savedAt: plan.savedAt, revision: plan.inventory.revision,
      digest: plan.inventory.digest, branch: plan.remote.branch, tip: plan.remote.parentCommitSha };
    const decision = await scope.onConfirm({ title: 'Push this app source to GitHub?',
      description: plan.remote.folderExists
        ? 'Replace the app’s source folder in the private repository. This will not publish to Pages.'
        : 'Commit the reviewed files to the existing private repository. This will not publish to Pages.',
      binding, details: [
        { label: 'App', value: name }, { label: 'Repository and branch', value: binding.repository + ' · ' + binding.branch },
        { label: 'Files', value: String(plan.inventory.files.length + 1) },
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
      await app(id);
      const credential = await secrets.openShipping(id, plan.credentialId, 'github');
      if (!credential || credential.connection.repository !== plan.repository || credential.connection.savedAt !== plan.savedAt) {
        return refuse('The GitHub source connection changed. Plan again.');
      }
      const backup = await github.backup({ repository: plan.repository, token: credential.token, appId: id, folder: plan.folder, signal: active });
      const remote = await backup.inspect();
      if (remote.branch !== plan.remote.branch || remote.parentCommitSha !== plan.remote.parentCommitSha ||
          remote.baseTreeSha !== plan.remote.baseTreeSha) {
        return refuse('The GitHub branch changed since you reviewed this push. Review a new plan before pushing.');
      }
      if (remote.folderExists !== plan.remote.folderExists) {
        return refuse('The GitHub target folder changed since you reviewed this push. Review a new plan before pushing.');
      }
      await backup.assertOwnedFolder(remote);
      const current = await inventory(id, active);
      if (current.digest !== plan.inventory.digest || current.revision !== plan.inventory.revision) {
        return refuse('The saved source or dependency pins changed. Plan again.');
      }
      const slot = (await secrets.shippingRows(id)).find(row => row.id === plan.credentialId);
      if (!slot || slot.savedAt !== plan.savedAt) return refuse('The GitHub source connection changed. Plan again.');
      active.throwIfAborted();
      return backup.commit(plan.remote, plan.inventory, progress);
    } });
    const outcome = await jobs.wait({ job, signal, budgetMs: 180_000 });
    if (outcome.state === 'done') return outcome.result;
    job.controller.abort();
    return refuse('Jenzi did not receive a source push result. Check the GitHub branch before planning again.');
  }

  async function dispatch(tool: ShippingTool, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope): Promise<ShippingDispatchOutput> {
    const { id, name } = await app(input.id);
    if (tool === 'shipping.push_plan') return planPush(id, input, signal, scope);
    if (tool === 'shipping.push') return push(id, name, input, signal, scope);
    if (tool === 'shipping.connect') return { href: shippingPath(id) };
    if (tool === 'shipping.connections') return { credentials: await connections(id) };
    if (tool === 'shipping.verify') {
      const providerId = slot(input.providerId);
      const saved = (await secrets.shippingRows(id)).find(row => row.providerId === providerId);
      const opened = saved && await secrets.openShipping(id, saved.id, providerId);
      if (!opened) throw new ToolInputError({ message: 'Save a verified GitHub connection in Ship first.' });
      const { account, repository } = await github.verify(providerId, opened.connection.repository, opened.token);
      return { verified: true, providerId, account, repository };
    }
    if (tool === 'shipping.download') {
      const { files: source, revision } = await projects.readShippingSource(id, signal);
      const archive = await packageSource(source, 'jenzi-' + id.slice(0, 8));
      signal.throwIfAborted();
      const record = files.save({ principalId: ownerId, workspaceId: id, content: { archive } });
      const url = '/api/ship/' + id + '/download/' + record.planId;
      return { url, revision, filename: archive.name, expiresAt: new Date(record.expiresAtMs).toISOString() };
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
  async function ownerDispatch(tool: OwnerShippingTool, input: Record<string, unknown>, signal: AbortSignal): Promise<OwnerShippingOutput> {
    const { id } = await app(input.id);
    if (tool === 'shipping.providers') return { providers: shippingProviders, switchedOff: [], refusals: [] };
    const providerId = slot(input.providerId);
    const expectedId = typeof input.credentialId === 'string' && appIdPattern.test(input.credentialId) ? input.credentialId : undefined;
    const current = (await secrets.shippingRows(id)).find(row => row.providerId === providerId);
    if (current?.id !== expectedId) throw new ToolInputError({ message: 'The saved connection changed. Reopen Ship and try again.' });
    const { token, ...verified } = await github.verify(providerId, input.repository, input.token);
    signal.throwIfAborted();
    return summary(await secrets.saveShipping(id, expectedId, token, { ...verified, savedAt: new Date().toISOString() }, signal));
  }
  async function download(request: IncomingMessage, response: ServerResponse, path: string) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'GET' || request.headers.host !== new URL(origin).host ||
        request.headers['sec-fetch-site'] !== 'same-origin' || request.headers.authorization !== undefined) {
      response.writeHead(403).end();
      return;
    }
    const match = /^\/api\/ship\/([\da-f-]{36})\/download\/([\da-f-]{36})$/.exec(path);
    if (!match || !appIdPattern.test(match[1]!)) { response.writeHead(404).end(); return; }
    try { await app(match[1]); }
    catch { response.writeHead(404).end(); return; }
    const result = files.take({ planId: match[2]!, principalId: ownerId, workspaceId: match[1]! });
    if (!result.ok) { response.writeHead(result.code === 'PLAN_EXPIRED' ? 410 : 404).end(); return; }
    const { archive } = result.plan;
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': archive.size,
      'Content-Disposition': 'attachment; filename="' + archive.name + '"', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' });
    const reader = archive.stream().getReader();
    try {
      while (!response.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
        await new Promise<void>((resolve, reject) => response.write(value, error => error ? reject(error) : resolve()));
      }
      response.end();
    } catch { response.destroy(); }
    finally { await reader.cancel(); }
  }
  // Ship has its own pnpm installation. Translate its published validation marker to the
  // same Jini class as the shell's HTTP and delegated tool error mappings.
  function rethrow(error: unknown): never {
    if (error instanceof ShippingInputError) throw new ToolInputError({ message: error.message }, { cause: error });
    throw error;
  }
  return {
    dispatch: (...args: Parameters<typeof dispatch>) => dispatch(...args).catch(rethrow),
    ownerDispatch: (...args: Parameters<typeof ownerDispatch>) => ownerDispatch(...args).catch(rethrow),
    download,
  };
}
