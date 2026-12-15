import { useEffect, useState } from 'react';
import { Notice } from '@jini-ai/ui-kit/react';
import type { CloudflareConnection, CloudflareStatus } from '../receipt';

export type CloudflarePort = {
  connection(signal: AbortSignal): Promise<{ connection?: CloudflareConnection; writable: boolean; targets: { id: string; label: string }[] }>;
  save(input: { accountId: string; project: string; revision: number }): Promise<CloudflareConnection>;
};
const phases: Record<CloudflareStatus['phase'], string> = {
  none: 'No Cloudflare deployment recorded.', cancelled: 'Publication cancelled.', running: 'Publishing the approved build…',
  reconcile: 'Deployment unconfirmed. Check status before another publish.', uploaded: 'Uploaded, not verified live.',
  'probe-failed': 'Uploaded, but the public app check failed.', live: 'Live on Cloudflare Pages.',
};

export function CloudflarePages({ port, receipt }: { port: CloudflarePort; receipt?: CloudflareStatus }) {
  const [metadata, setMetadata] = useState<Awaited<ReturnType<CloudflarePort['connection']>>>();
  const result = receipt;
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [load] = useState(() => port.connection);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(setMetadata, () => {
      if (!controller.signal.aborted) setError('Cloudflare Pages settings could not be loaded.');
    });
    return () => controller.abort();
  }, [load]);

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
      setError(cause instanceof Error ? cause.message : 'Could not complete the Cloudflare Pages request.');
    } finally { setBusy(false); }
  }
  const saved = metadata?.connection;
  return <section aria-labelledby="ship-cloudflare" className="site-transfer">
    <h2 id="ship-cloudflare" className="site-transfer-subtitle">Cloudflare Pages</h2>
    {metadata && <>
      {!metadata.writable && <p>Review only. Publishing is disabled until Jini can verify project ownership at creation and upload.</p>}
      <p className="site-transfer-lead">Save your Cloudflare API token above. Saving a connection checks token activity and read access to Pages in this account. Publishing requires Pages Edit permission.</p>
      <form key={saved?.revision ?? 0} onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
        <fieldset disabled={busy} className="source-control-credential-fields jenzi-pages-connection">
          <legend>{saved ? 'Replace Cloudflare connection' : 'Connect Cloudflare'}</legend>
          <label className="field"><span className="field-label">Account ID</span><input className="jini-input" name="accountId" required maxLength={32} defaultValue={saved?.accountId} /></label>
          <label className="field"><span className="field-label">Pages project</span><input className="jini-input" name="project" required maxLength={63} defaultValue={saved?.project} /></label>
          <div className="source-control-action"><button type="submit">Save Cloudflare connection</button></div>
        </fieldset>
      </form>
      {saved && <p role="status" className="jenzi-pages-review">Encrypted connection saved for {saved.project}.pages.dev · revision {saved.revision}</p>}
    </>}
    {error && <div role="alert"><Notice tone="danger">{error}</Notice></div>}
    {result && <p role="status">{phases[result.phase]} {result.live && result.url?.startsWith('https://') &&
      <a href={result.url} rel="noreferrer" target="_blank">{result.url}</a>}</p>}
  </section>;
}
