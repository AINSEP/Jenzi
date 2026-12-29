import { useEffect, useState } from 'react';
import type { GitBackupPort } from '@jini-ai/admin/screens/import-export/hooks/git-backup-port.hooks';
import type { CloudflareConnection, SkippedSourceFile } from '../receipt';

export function useSourceDownload(download: () => Promise<{ url: string; filename: string; skipped?: SkippedSourceFile[] }>,
  describeFailure: DescribeShippingFailure) {
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<SkippedSourceFile[]>([]);
  const [error, setError] = useState<string>();
  async function start() {
    setBusy(true);
    setError(undefined);
    setSkipped([]);
    try {
      const { url, filename, skipped } = await download();
      setSkipped(skipped ?? []);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
    } catch (cause) {
      setError(describeFailure(cause, 'Could not download the source ZIP.', 'SOURCE_DOWNLOAD_FAILED'));
    } finally { setBusy(false); }
  }
  return { busy, error, skipped, start };
}

export type DescribeShippingFailure = (cause: unknown, fallback: string, fallbackCode: string) => string;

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

/** Two repository slots, verified against GitHub with the token from Secrets. No token is typed or held here. */
export function useShippingConnections(port: ShippingConnectionsPort, describeFailure: DescribeShippingFailure) {
  const [load] = useState(() => port);
  const [rows, setRows] = useState<ShippingConnection[]>();
  const [drafts, setDrafts] = useState<Partial<Record<SlotId, string>>>({});
  const [busy, setBusy] = useState<SlotId>();
  const [errors, setErrors] = useState<Partial<Record<SlotId | 'load', string>>>({});
  useEffect(() => {
    let current = true;
    load.listCredentials().then(list => {
      if (current) setRows(list.credentials);
    }).catch(cause => { if (current) setErrors({ load: describeFailure(cause, 'Could not load the GitHub connections.', 'GITHUB_CONNECTION_READ_FAILED') }); });
    return () => { current = false; };
  }, [load, describeFailure]);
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
      setErrors({ [providerId]: describeFailure(cause, 'GitHub could not verify the repository.', 'GITHUB_CONNECTION_WRITE_FAILED') });
    } finally { setBusy(undefined); }
  }
  // A refusal is about the text that was sent, so editing that text retires it.
  function setDraft(providerId: SlotId, value: string) {
    setDrafts(current => ({ ...current, [providerId]: value }));
    setErrors(current => ({ ...current, [providerId]: undefined }));
  }
  return { rows, saved, drafts, setDraft,
    busy, errors, save };
}

export type CloudflarePort = {
  connection(signal: AbortSignal): Promise<{ connection?: CloudflareConnection; writable: boolean; targets: { id: string; label: string }[] }>;
  save(input: { accountId: string; project: string; revision: number }): Promise<CloudflareConnection>;
};

/** Load the Pages connection once, then save a replacement for the same account. */
export function useCloudflarePages(port: CloudflarePort, describeFailure: DescribeShippingFailure) {
  const [metadata, setMetadata] = useState<Awaited<ReturnType<CloudflarePort['connection']>>>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [load] = useState(() => port.connection);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setMetadata(value);
      setError(undefined);
    }, cause => {
      if (!controller.signal.aborted) setError(describeFailure(cause,
        'Cloudflare Pages settings could not be loaded.', 'CLOUDFLARE_CONNECTION_READ_FAILED'));
    });
    return () => controller.abort();
  }, [load, describeFailure, attempt]);
  const retry = () => setAttempt(count => count + 1);
  async function save(form: HTMLFormElement) {
    if (busy || !metadata) return;
    setBusy(true);
    setError(undefined);
    try {
      const fields = new FormData(form);
      const connection = await port.save({ accountId: String(fields.get('accountId')).trim(),
        project: String(fields.get('project')).trim(), revision: metadata.connection?.revision ?? 0 });
      setMetadata({ ...metadata, connection });
    } catch (cause) {
      setError(describeFailure(cause, 'Could not save Cloudflare Pages settings.', 'CLOUDFLARE_CONNECTION_WRITE_FAILED'));
    } finally { setBusy(false); }
  }
  return { metadata, error, busy, save, retry };
}
