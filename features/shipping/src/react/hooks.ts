import { useState } from 'react';
import { useSourceControlCredentials } from '@jini-ai/devops/source-control/react/hooks/use-source-control-credentials.hooks';
import { useFetchQuery } from '@jini-ai/ui/fetch-query';
import { localizeSourceControlProviders } from '@jini-ai/admin/shell/lib/descriptor-i18n';
import { credentialDraftError as jiniCredentialDraftError } from '@jini-ai/admin/security';
import { sourceControlCredentialsLoadErrorMessage, sourceControlCredentialSaveErrorMessage } from '@jini-ai/admin/source-control/source-control-i18n';
import { assertCredentialToken, CredentialInputError } from '@jini-ai/platform/secrets/credential-token';
import { useGitBackup } from '@jini-ai/admin/screens/import-export/hooks/use-git-backup.hooks';
import type { GitBackupPort } from '@jini-ai/admin/screens/import-export/hooks/git-backup-port.hooks';

export function useSourceDownload(download: () => Promise<{ url: string; filename: string }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function start() {
    setBusy(true);
    setError(undefined);
    try {
      const { url, filename } = await download();
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the source ZIP.');
    } finally { setBusy(false); }
  }
  return { busy, error, start };
}

type CredentialHookInput = Parameters<typeof useSourceControlCredentials>[0];
export type ShippingConnectionsPort = CredentialHookInput['port'];
export type ShippingBackupPort = Pick<GitBackupPort, 'plan' | 'push'>;
export const english = (key: string) => key;
const describeApiError: CredentialHookInput['describeApiError'] = ({ e, fallback }) => e instanceof Error ? e.message : fallback;
const credentialDraftError: CredentialHookInput['credentialDraftError'] = ({ value }, options) =>
  jiniCredentialDraftError({ value, assertToken: ({ value: draft }) => assertCredentialToken({ value: draft, hosted: true }),
    describeInputError: ({ error }) => error instanceof CredentialInputError ? error.message : undefined }, { required: options?.required });

export function useShippingConnections(port: ShippingConnectionsPort) {
  return useSourceControlCredentials({
    port, locale: 'en', t: english, useFetchQueryHook: useFetchQuery, localizeSourceControlProviders,
    credentialDraftError, translateCredentialMessage: ({ message }) => message, describeApiError,
    sourceControlCredentialsLoadErrorMessage, sourceControlCredentialSaveErrorMessage,
    classifyCredentialSubmitError: ({ error }) => error instanceof Error
      ? { kind: 'validation', detail: error.message } : { kind: 'generic' },
  }, {});
}

const sourceCopy: Record<string, string> = {
  'Git backup': 'Push source to GitHub',
  'Commit this site to a private Git repository.': 'Commit the saved source and dependency pins to the private repository’s existing default branch.',
  'Plan backup': 'Review source push',
  'Push backup': 'Push source',
  'Pushing…': 'Waiting for approval or pushing…',
  'Backed up to {repository}.': 'Source pushed to {repository}.',
  'Back up again': 'Plan another push',
};
export const sourceText = (key: string) => sourceCopy[key] ?? key;
export function useShippingBackup(port: ShippingBackupPort, saved: Awaited<ReturnType<ShippingConnectionsPort['createCredential']>>) {
  return useGitBackup({ port: { ...port, listConnections: async () => [saved] }, t: sourceText, host: { describeError: describeApiError } });
}

type PagesPlan = { planId: string; repository: string; revision: string; url: string };
type PagesResult = { published: boolean; live: boolean; url?: string; revision?: string };
export type PagesPort = {
  plan(): Promise<PagesPlan>;
  publish(planId: string): Promise<PagesResult>;
  status(): Promise<PagesResult>;
};

// The target is fixed by the saved connection. Jenzi's window-bound approval consumes the plan even on denial.
export function usePages(port: PagesPort) {
  const [plan, setPlan] = useState<PagesPlan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<PagesResult>();
  const [cancelled, setCancelled] = useState(false);
  async function run(action: 'plan' | 'publish' | 'status') {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    setPlan(undefined);
    setCancelled(false);
    try {
      if (action === 'plan') return setPlan(await port.plan());
      const next = action === 'publish' && plan ? await port.publish(plan.planId) : await port.status();
      setCancelled(action === 'publish' && !next.published);
      setResult(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reach GitHub Pages.');
    } finally { setBusy(false); }
  }
  return { plan, result, busy, error, cancelled, run };
}
