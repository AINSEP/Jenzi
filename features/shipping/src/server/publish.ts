import { createPublishJobStore } from '@jini-ai/devops/deploy';
import type { StaticPublishOutcome } from '@jini-ai/devops/deploy/site/static-publish/types';
import type { CloudflarePlan, CloudflareStatus } from '../receipt.ts';
import { cloudflareTarget as target, inspectPages, pagesUrl, refusePages, stale, unavailable, validAccount, validProject,
  type CloudflareFixture, type Remote } from './cloudflare.ts';
import { sourceInventory } from './artifacts.ts';
import { pagesArtifact } from './pages-artifact.ts';
import { deployPages } from './pages-adapter.ts';
import { pagesHistory, type PagesRecord } from './pages-history.ts';
import type { ApprovalScope, ShippingPorts } from './operations.ts';
import { SiteBackupPlanStore } from './store.ts';

type Review = { plan: Omit<CloudflarePlan, 'planId'>; credentialId: string };
const empty = (phase: CloudflareStatus['phase'], requestId?: string): CloudflareStatus =>
  ({ target, phase, published: false, live: false, requestId });
const matches = (record: PagesRecord, remote?: Remote) => remote && remote.appId === record.appId
  && remote.branch === 'main' && remote.requestId === record.planId && (!record.projectId || remote.projectId === record.projectId);

/** The simulator supplies a fresh unauthenticated browser. Both canonical identity checks bracket
 * proof and interaction so a promotion during the probe cannot turn a stale deployment green. */
async function prove(record: PagesRecord, fixture: CloudflareFixture, signal: AbortSignal): Promise<CloudflareStatus> {
  const { accountId, project, revision, digest, deploymentId, planId: requestId } = record;
  if (!deploymentId) return empty('reconcile', requestId);
  const result: CloudflareStatus = { target, requestId, revision, digest, deploymentId, published: true, live: false, phase: 'uploaded' };
  const url = pagesUrl(project);
  const current = () => {
    const remote = fixture.inspect(accountId, project);
    return matches(record, remote) && remote?.deploymentId === deploymentId && remote.production === deploymentId;
  };
  if (!current()) return result;
  try {
    if (await fixture.readProof(url, signal) === digest && await fixture.verifyAction(url, signal) && current()) {
      return { ...result, phase: 'live', live: true, url };
    }
  } catch { signal.throwIfAborted(); }
  return { ...result, phase: 'probe-failed' };
}

export function createPagesPublisher(ports: ShippingPorts, emit: (id: string, receipt: CloudflareStatus) => void) {
  const { secrets, transport } = ports;
  const fixture = transport?.cloudflareFixture;
  const plans = new SiteBackupPlanStore<Review>({}, { ttlMs: 5 * 60_000 });
  const jobs = createPublishJobStore<StaticPublishOutcome>({});
  const history = (id: string) => pagesHistory(ports.location(id), id);

  /** Resolve a lost response or a failed terminal journal write by exact request ownership only. */
  async function reconcile(id: string, store: ReturnType<typeof pagesHistory>) {
    const record = await store.read();
    if (!record?.pending || !fixture) return record;
    const remote = fixture.inspect(record.accountId, record.project);
    if (remote && matches(record, remote) && remote.appId === id) {
      const settled = { ...record, projectId: remote.projectId, deploymentId: remote.deploymentId, pending: false };
      await store.write(settled);
      return settled;
    }
    return record;
  }

  async function status(id: string, signal: AbortSignal, requested?: unknown): Promise<CloudflareStatus> {
    if (requested !== undefined && !ports.isId(requested)) return stale();
    const job = jobs.get({ scopeId: id, requestId: requested });
    if (job?.status === 'running') return empty('running', job.requestId);
    const store = history(id);
    const record = await store.lock(() => reconcile(id, store));
    if (!record || requested && record.planId !== requested) return empty('none');
    if (!fixture || record.pending) return empty('reconcile', record.planId);
    return prove(record, fixture, signal);
  }

  async function plan(id: string, principalId: string, signal: AbortSignal): Promise<CloudflarePlan> {
    const connection = await secrets.cloudflareConnection(id);
    if (!connection || !validAccount(connection.accountId) || !validProject(connection.project)) {
      return refusePages('Save a Cloudflare Pages connection in Ship first.');
    }
    const { accountId, project, revision: credentialRevision } = connection;
    const opened = await secrets.openCloudflare(id, connection.id, credentialRevision);
    if (!opened || opened.accountId !== accountId || opened.project !== project) return stale();
    const store = history(id);
    const last = await store.lock(() => reconcile(id, store));
    if (last?.pending) return refusePages('The previous request needs reconciliation. Check Pages status before a new review.');
    const remote = await inspectPages(id, connection, opened.token, signal, transport);
    if (remote && (last?.accountId !== accountId || last.project !== project || last.projectId !== remote.projectId)) {
      return refusePages('This project is not recorded as owned by this app.');
    }
    const { revision, digest, sourceDigest, dependencyDigest } = pagesArtifact(id, await ports.readSource(id, signal, 'assets'), opened.token);
    signal.throwIfAborted();
    const content: Review = { credentialId: connection.id, plan: Object.freeze({
      target, accountId, project, url: pagesUrl(project), revision, digest, sourceDigest, dependencyDigest, credentialRevision,
      branch: 'main', projectId: remote?.projectId ?? null, production: remote?.production ?? null,
      latestDeployment: remote?.deploymentId ?? null, effect: remote ? 'update' : 'create', writable: Boolean(fixture),
    }) };
    const { planId } = plans.save({ workspaceId: id, principalId, content });
    return { ...content.plan, planId };
  }

  async function publish(id: string, name: string, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope) {
    if (!fixture || !transport) return refusePages(unavailable);
    if (!scope?.onConfirm || !ports.isId(input.planId) || Object.keys(input).some(key => !['id', 'target', 'planId', 'windowId'].includes(key))) return stale();
    const record = plans.take({ workspaceId: id, principalId: ports.windowBinding(scope.windowId), planId: input.planId });
    if (!record.ok) return stale();
    const { credentialId, expiresAtMs, planId } = record.plan;
    const approved: CloudflarePlan = Object.freeze({ ...record.plan.plan, planId });
    const { accountId, project, branch, revision, digest, url, projectId, production, effect, credentialRevision } = approved;
    const decision = await scope.onConfirm({
      title: 'Publish this web app on Cloudflare Pages?',
      description: effect === 'create' ? 'Create a public project and deploy the saved web app.' : 'Replace the current public deployment.',
      details: [{ label: 'App', value: name }, { label: 'Account', value: accountId }, { label: 'Project', value: project },
        { label: 'Public address', value: url }, { label: 'Current production', value: production ?? 'None' }],
      detailDisclosure: { label: 'Details', details: [{ label: 'Branch', value: branch }, { label: 'Revision', value: revision },
        { label: 'Artifact digest', value: digest }, { label: 'Request', value: planId }] },
      binding: { action: target, app: id, planId, accountId, project, url, effect, branch, projectId: projectId ?? 'absent',
        production: production ?? 'none', latestDeployment: approved.latestDeployment ?? 'none', credentialId, credentialRevision, revision, digest,
        sourceDigest: approved.sourceDigest, dependencyDigest: approved.dependencyDigest },
    });
    signal.throwIfAborted();
    if (decision !== 'confirm') return empty('cancelled', planId);
    if (jobs.latest()?.status === 'running') return refusePages('Another Pages deployment is running. Check status first.');
    jobs.begin({ scopeId: id, target, requestId: planId, jobId: planId, startedAtIso: new Date().toISOString() });
    emit(id, empty('running', planId));
    const store = history(id);
    try {
      const result = await store.lock(async () => {
        const prior = await reconcile(id, store);
        if (prior?.pending) return stale();
        const checkCredential = async () => {
          signal.throwIfAborted();
          await ports.resolveApp(id);
          const current = await secrets.cloudflareConnection(id);
          if (current?.id !== credentialId || current.revision !== credentialRevision || current.accountId !== accountId ||
              current.project !== project || Date.now() >= expiresAtMs) return stale();
        };
        const rebuild = async () => {
          await checkCredential();
          const opened = await secrets.openCloudflare(id, credentialId, credentialRevision);
          if (!opened || opened.accountId !== accountId || opened.project !== project) return stale();
          const artifact = pagesArtifact(id, await ports.readSource(id, signal, 'assets'), opened.token);
          if (artifact.digest !== digest || artifact.revision !== revision || artifact.sourceDigest !== approved.sourceDigest
              || artifact.dependencyDigest !== approved.dependencyDigest) return stale();
          return artifact;
        };
        await rebuild();
        const remote = fixture.inspect(accountId, project);
        if (projectId === null ? remote !== undefined : remote?.appId !== id || remote.projectId !== projectId ||
          remote.branch !== branch || remote.production !== production || remote.deploymentId !== approved.latestDeployment
          || prior?.projectId !== projectId || prior.accountId !== accountId || prior.project !== project) return stale();
        const revalidate = async () => {
          // The adapter holds immutable bytes. Reject even a later source or pin change before it
          // asks for an upload session or performs any simulated write.
          const current = await ports.readSource(id, signal);
          if (current.revision !== revision || sourceInventory(current.files, id, revision).digest !== approved.sourceDigest) return stale();
          await checkCredential();
          const next = fixture.inspect(accountId, project);
          if (projectId === null && !next) return;
          if (next?.appId !== id || next.branch !== branch || next.production !== production
            || next.deploymentId !== approved.latestDeployment || (projectId ? next.projectId !== projectId : next.requestId !== planId)) return stale();
        };
        const pending: PagesRecord = { appId: id, accountId, project, planId, projectId, revision, digest, deploymentId: null, pending: true };
        await store.write(pending);
        const deploymentId = await deployPages({ appId: id, plan: approved, credentialId, secrets, transport, signal, jobs,
          rebuild, revalidate }).catch(async error => {
          // Only the in-process simulator can prove the absence of an uncertain write. A request
          // that created its own project keeps the intent for exact-ID recovery, never an auto-retry.
          const observed = fixture.inspect(accountId, project);
          if (observed?.requestId === planId) await reconcile(id, store);
          else if (!observed || observed.appId !== id || observed.requestId === remote?.requestId) {
            await store.restore(planId, prior);
          }
          throw error;
        });
        const current = fixture.inspect(accountId, project);
        if (!current || !matches(pending, current) || current.deploymentId !== deploymentId) return stale();
        const saved = { ...pending, pending: false, projectId: current.projectId, deploymentId };
        await store.write(saved);
        return prove(saved, fixture, signal);
      });
      jobs.settle({ jobId: planId, status: 'completed', finishedAtIso: new Date().toISOString() });
      emit(id, result);
      return result;
    } catch (error) {
      jobs.settle({ jobId: planId, status: 'errored', finishedAtIso: new Date().toISOString() });
      emit(id, empty('reconcile', planId));
      throw error;
    }
  }
  return { plan, publish, status };
}
