import { useEffect, useState } from 'react';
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

type CredentialHookInput = Parameters<typeof import('@jini-ai/devops/source-control/react/hooks/use-source-control-credentials.hooks').useSourceControlCredentials>[0];
type JiniConnectionsPort = CredentialHookInput['port'];
/** The GitHub connections only keep a repository. The token lives on the Secrets page and `tokenSaved` says whether it is there. */
export type ShippingConnectionsPort = JiniConnectionsPort & { tokenSaved(): Promise<boolean> };
export type ShippingConnection = Awaited<ReturnType<ShippingConnectionsPort['createCredential']>> & { repository?: string; account?: string };
export const githubSlots = [
  { providerId: 'github', title: 'GitHub source', hint: 'The private repository that holds your app’s source.' },
  { providerId: 'github-pages', title: 'GitHub Pages', hint: 'The public repository that serves your published site.' },
] as const;
type SlotId = typeof githubSlots[number]['providerId'];
export type ShippingBackupPort = Pick<GitBackupPort, 'plan' | 'push'>;
export const english = (key: string) => key;
const describeApiError: CredentialHookInput['describeApiError'] = ({ e, fallback }) => e instanceof Error ? e.message : fallback;

/** Two repository slots, verified against GitHub with the token from Secrets. No token is typed or held here. */
export function useShippingConnections(port: ShippingConnectionsPort) {
  const [rows, setRows] = useState<ShippingConnection[]>();
  const [tokenSaved, setTokenSaved] = useState<boolean>();
  const [drafts, setDrafts] = useState<Partial<Record<SlotId, string>>>({});
  const [busy, setBusy] = useState<SlotId>();
  const [errors, setErrors] = useState<Partial<Record<SlotId | 'load', string>>>({});
  useEffect(() => {
    let current = true;
    Promise.all([port.listCredentials(), port.tokenSaved()]).then(([list, saved]) => {
      if (current) { setRows(list.credentials); setTokenSaved(saved); }
    }).catch(cause => { if (current) setErrors({ load: describeApiError({ e: cause, fallback: 'Could not load the GitHub connections.' }) }); });
    return () => { current = false; };
  }, [port]);
  const saved = (providerId: SlotId) => rows?.find(row => row.providerId === providerId);
  async function save(providerId: SlotId) {
    const repository = (drafts[providerId] ?? '').trim();
    if (!repository || busy) return;
    const existing = saved(providerId);
    setBusy(providerId);
    setErrors({});
    try {
      const connection = { providerId, repository, token: '' };
      const next = existing ? await port.updateCredential({ id: existing.id, input: { connection } })
        : await port.createCredential({ label: providerId, connection });
      setRows(list => [...(list ?? []).filter(row => row.providerId !== providerId), next]);
      setDrafts(current => ({ ...current, [providerId]: '' }));
      setTokenSaved(true);
    } catch (cause) {
      setErrors({ [providerId]: describeApiError({ e: cause, fallback: 'GitHub could not verify the repository.' }) });
    } finally { setBusy(undefined); }
  }
  return { rows, saved, tokenSaved, drafts, setDraft: (providerId: SlotId, value: string) => setDrafts(current => ({ ...current, [providerId]: value })),
    busy, errors, save };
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
