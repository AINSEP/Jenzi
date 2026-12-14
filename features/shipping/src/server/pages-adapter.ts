import { randomUUID } from 'node:crypto';
import { createNoopTracker } from '@jini-ai/diagnostics/observability';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { firstExportFailure } from '@jini-ai/devops/static-export/failure-summary';
import { publishStaticSite, type StaticPublishDeps } from '@jini-ai/devops/deploy/site/static-publish/adapter';
import type { CloudflarePlan } from '../receipt.ts';
import { cloudflareHost, cloudflareTarget, pagesRegistry, refusePages, stale, unavailable, type CloudflareSecrets } from './cloudflare.ts';
import type { ShippingTransport } from './github.ts';
import type { pagesArtifact } from './pages-artifact.ts';

/** DevOps rebuilds immediately before uploading. Only this invocation's sealed credential and this
 * exact reviewed output may be used. No disk output, generic credential fallback or provider error copy. */
export async function deployPages({ appId, plan, credentialId, secrets, transport, signal, jobs, rebuild, revalidate }: {
  appId: string; plan: CloudflarePlan; credentialId: string; secrets: CloudflareSecrets;
  transport: ShippingTransport; signal: AbortSignal; jobs: StaticPublishDeps['publishJobs'];
  rebuild(): Promise<ReturnType<typeof pagesArtifact>>; revalidate(): Promise<void>;
}) {
  if (!transport.cloudflareFixture) return refusePages(unavailable);
  const basis = { id: credentialId, revision: plan.credentialRevision };
  let changed = false;
  async function verify() {
    try { await revalidate(); }
    catch (error) { changed = true; throw error; }
  }
  const hostKit = cloudflareHost(transport, signal, { appId, plan, revalidate: verify });
  const unavailableCredential = 'The reviewed Pages credential is unavailable.';
  const outcome = await publishStaticSite({
    publishJobs: jobs, createNoopTracker, createDeployHostKit: () => hostKit, hostKit,
    loadDeployTargets: ({ workspaceId }) => pagesRegistry(workspaceId),
    credentialSource: {
      async resolve(input) {
        const opened = input.workspaceId === appId && input.credentialId === credentialId && input.target === cloudflareTarget
          && await secrets.openCloudflare(appId, credentialId, basis.revision);
        if (!opened || opened.accountId !== plan.accountId || opened.project !== plan.project) {
          changed = true;
          return { ok: false, reason: unavailableCredential };
        }
        return { ok: true, token: opened.token, accountId: opened.accountId, credentialId, basis };
      },
      async isConfigured(input) {
        const current = await secrets.cloudflareConnection(appId);
        if (input.workspaceId === appId && input.target === cloudflareTarget && input.credentialId === credentialId
          && current?.id === credentialId && current.revision === basis.revision) return { configured: true, basis };
        return { configured: false, reason: unavailableCredential };
      },
    },
    firstExportFailure: report => firstExportFailure({ report }),
    defaultPublicPageSecurityHeaders: () => ({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }),
    redactSecretShapes: ({ text }) => redactSecretShapes({ text, policy: {} }),
    rmSync: () => {}, // The export lives entirely in memory. Never remove a host path for this operation.
    warn: () => {}, issueCredentialSetup: () => ({ setupToolId: 'shipping.connect' }),
    rewriteFormActions: () => refusePages('Cloudflare Pages can only publish static apps.'),
  }, {
    workspaceId: appId, requestId: plan.planId, credentialId, projectName: plan.project,
    config: { target: cloudflareTarget, resourceName: plan.project }, idGen: { newId: randomUUID },
    publishOutputRootDir: 'virtual',
    onProgress: ({ progress }) => jobs.progress({ jobId: plan.planId, progress }),
    async exportSiteBound({ outputDir, publicUrl }) {
      try {
        if (publicUrl !== plan.url) return stale();
        return (await rebuild()).report(outputDir);
      } catch (error) { changed = true; throw error; }
    },
  });
  if (changed) return stale();
  if (!outcome.ok || outcome.targetId !== plan.target || outcome.url !== plan.url ||
      outcome.credentialId !== credentialId || !outcome.deploymentId || !/^[a-zA-Z0-9_-]{1,80}$/.test(outcome.deploymentId)) {
    return refusePages('Deployment was not confirmed. Check Pages status before another review.');
  }
  return outcome.deploymentId;
}
