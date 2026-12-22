export const watchSourcePushReceipt = 'shipping.watch_push_receipt';

export type SkippedSourceFile = { path: string; reason: string };

export type SourcePushReceipt = {
  skipped?: SkippedSourceFile[];
  repository: string;
  branch: string;
  revision: string;
  commitSha: string;
  commitUrl: string;
};

export type CloudflareConnection = {
  providerId: 'cloudflare-pages'; purpose: 'public-web'; id: string; accountId: string; project: string; revision: number;
};
export type CloudflarePlan = {
  target: 'cloudflare-pages'; planId: string; accountId: string; project: string; url: string; revision: string;
  sourceDigest: string; dependencyDigest: string; digest: string; credentialRevision: number; branch: 'main';
  projectId: string | null; production: string | null; latestDeployment: string | null; effect: 'create' | 'update'; writable: boolean;
};
export type CloudflareStatus = {
  target: 'cloudflare-pages'; published: boolean; live: boolean; requestId?: string; revision?: string;
  deploymentId?: string; digest?: string; url?: string;
  phase: 'none' | 'cancelled' | 'running' | 'reconcile' | 'uploaded' | 'probe-failed' | 'live';
};
