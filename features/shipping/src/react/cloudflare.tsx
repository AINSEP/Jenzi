import { Notice } from '@jini-ai/ui-kit/react';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import '@jini-ai/ui/load-failure.css';
import type { CloudflareStatus } from '../receipt';
import { useCloudflarePages, type CloudflarePort, type DescribeShippingFailure } from './hooks.ts';
const phases: Record<CloudflareStatus['phase'], string> = {
  none: 'No Cloudflare deployment recorded.', cancelled: 'Publication cancelled.', running: 'Publishing the approved build…',
  reconcile: 'Deployment unconfirmed. Check status before another publish.', uploaded: 'Uploaded, not verified live.',
  'probe-failed': 'Uploaded, but the public app check failed.', live: 'Live on Cloudflare Pages.',
};

export function CloudflarePages({ port, receipt, describeFailure }: { port: CloudflarePort; receipt?: CloudflareStatus; describeFailure: DescribeShippingFailure }) {
  const { metadata, error, busy, save, retry } = useCloudflarePages(port, describeFailure);
  const result = receipt;
  const saved = metadata?.connection;
  return <section aria-labelledby="ship-cloudflare" className="site-transfer">
    <h2 id="ship-cloudflare" className="site-transfer-subtitle">Cloudflare Pages</h2>
    {metadata && <>
      {!metadata.writable && <p>Review only. Publishing is disabled until Jenzi can verify project ownership at creation and upload.</p>}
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
    {error && (metadata ? <div role="alert"><Notice tone="danger">{error}</Notice></div>
      : <LoadFailureNotice message={error} onRetry={retry} retryLabel="Try again" retryingLabel="Trying again…" />)}
    {result && <p role="status">{phases[result.phase]} {result.live && result.url?.startsWith('https://') &&
      <a href={result.url} rel="noreferrer" target="_blank">{result.url}</a>}</p>}
  </section>;
}
