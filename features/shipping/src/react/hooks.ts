import { useEffect, useState } from 'react';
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
export type ShippingConnectionsPort = JiniConnectionsPort;
export type ShippingConnection = Awaited<ReturnType<ShippingConnectionsPort['createCredential']>> & { repository?: string; account?: string };
export const githubSlots = [
  { providerId: 'github', title: 'GitHub source', hint: 'The private repository that holds all faces of your app and their shared code.' },
  { providerId: 'github-pages', title: 'GitHub Pages', hint: 'The public repository for GitHub Pages. Save a GitHub Pages token above, or use the GitHub token.' },
] as const;
type SlotId = typeof githubSlots[number]['providerId'];
export type ShippingBackupPort = Pick<GitBackupPort, 'plan' | 'push'>;
export const english = (key: string) => key;
const describeApiError: CredentialHookInput['describeApiError'] = ({ e, fallback }) => e instanceof Error ? e.message : fallback;

/** Two repository slots, verified against GitHub with the token from Secrets. No token is typed or held here. */
export function useShippingConnections(port: ShippingConnectionsPort) {
  const [load] = useState(() => port);
  const [rows, setRows] = useState<ShippingConnection[]>();
  const [drafts, setDrafts] = useState<Partial<Record<SlotId, string>>>({});
  const [busy, setBusy] = useState<SlotId>();
  const [errors, setErrors] = useState<Partial<Record<SlotId | 'load', string>>>({});
  useEffect(() => {
    let current = true;
    load.listCredentials().then(list => {
      if (current) setRows(list.credentials);
    }).catch(cause => { if (current) setErrors({ load: describeApiError({ e: cause, fallback: 'Could not load the GitHub connections.' }) }); });
    return () => { current = false; };
  }, [load]);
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
    } catch (cause) {
      setErrors({ [providerId]: describeApiError({ e: cause, fallback: 'GitHub could not verify the repository.' }) });
    } finally { setBusy(undefined); }
  }
  return { rows, saved, drafts, setDraft: (providerId: SlotId, value: string) => setDrafts(current => ({ ...current, [providerId]: value })),
    busy, errors, save };
}
