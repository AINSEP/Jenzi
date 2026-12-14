import { useEffect, useState } from 'react';
import { Button, Notice } from '@jini-ai/ui-kit/react';
import { SecretInput } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import type { CloudflareConnection, CloudflarePlan, CloudflareStatus } from '../receipt';

export type CloudflarePort = {
  connection(signal: AbortSignal): Promise<{ connection?: CloudflareConnection; writable: boolean; targets: { id: string; label: string }[] }>;
  save(input: { accountId: string; project: string; revision: number; token: string }): Promise<CloudflareConnection>;
  plan(): Promise<CloudflarePlan>;
  publish(planId: string): Promise<CloudflareStatus>;
  status(): Promise<CloudflareStatus>;
};
const phases: Record<CloudflareStatus['phase'], string> = {
  none: 'No Cloudflare deployment recorded.', cancelled: 'Publication cancelled.', running: 'Publishing the approved build…',
  reconcile: 'Deployment unconfirmed. Check status before another publish.', uploaded: 'Uploaded, not verified live.',
  'probe-failed': 'Uploaded, but the public app check failed.', live: 'Live on Cloudflare Pages.',
};

export function CloudflarePages({ port, receipt }: { port: CloudflarePort; receipt?: CloudflareStatus }) {
  const [metadata, setMetadata] = useState<Awaited<ReturnType<CloudflarePort['connection']>>>();
  const [plan, setPlan] = useState<CloudflarePlan>();
  const [result, setResult] = useState<CloudflareStatus>();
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
  useEffect(() => { if (receipt) setResult(receipt); }, [receipt]);

  async function run(action: 'save' | 'plan' | 'publish' | 'status', form?: HTMLFormElement) {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    setPlan(undefined);
    try {
      if (action === 'save' && form && metadata) {
        const fields = new FormData(form);
        const token = String(fields.get('token'));
        form.querySelector<HTMLInputElement>('input[name=token]')!.value = '';
        const connection = await port.save({ accountId: String(fields.get('accountId')).trim(),
          project: String(fields.get('project')).trim(), revision: metadata.connection?.revision ?? 0, token });
        setMetadata({ ...metadata, connection });
      } else if (action === 'plan') setPlan(await port.plan());
      else setResult(action === 'publish' && plan ? await port.publish(plan.planId) : await port.status());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete the Cloudflare Pages request.');
    } finally { setBusy(false); }
  }
  const saved = metadata?.connection;
  return <section aria-labelledby="ship-cloudflare" className="site-transfer">
    <h2 id="ship-cloudflare" className="site-transfer-subtitle">Cloudflare Pages</h2>
    {metadata && <>
      {!metadata.writable && <p>Review only. Publishing is disabled until Jini can verify project ownership at creation and upload.</p>}
      <p className="site-transfer-lead">Saving checks token activity and read access to Pages in this account. Publishing requires Pages Edit permission.</p>
      <form key={saved?.revision ?? 0} onSubmit={event => { event.preventDefault(); void run('save', event.currentTarget); }}>
        <fieldset disabled={busy} className="source-control-credential-fields jenzi-pages-connection">
          <legend>{saved ? 'Replace Cloudflare connection' : 'Connect Cloudflare'}</legend>
          <label className="field"><span className="field-label">Account ID</span><input className="jini-input" name="accountId" required maxLength={32} defaultValue={saved?.accountId} /></label>
          <label className="field"><span className="field-label">Pages project</span><input className="jini-input" name="project" required maxLength={63} defaultValue={saved?.project} /></label>
          <div className="field"><label className="field-label" htmlFor="cloudflare-token">Cloudflare API token</label>
            <SecretInput id="cloudflare-token" label="Cloudflare API token" name="token" required autoComplete="new-password" /></div>
          <div className="source-control-action"><button type="submit">Save Cloudflare connection</button></div>
        </fieldset>
      </form>
      {saved && <p role="status" className="jenzi-pages-review">Encrypted connection saved for {saved.project}.pages.dev · revision {saved.revision}</p>}
      {plan && <p className="jenzi-pages-review">{plan.effect === 'create' ? 'Create' : 'Update'} {plan.url} in account {plan.accountId}<br />
        Current production · {plan.production ?? 'None'}<br />Revision <code>{plan.revision}</code><br />Build <code>{plan.digest}</code></p>}
      <div className="site-export-actions">
        <Button variant="primary" disabled={!saved || busy} onPress={() => void run(plan?.writable ? 'publish' : 'plan')}>
          {plan?.writable ? 'Publish to Cloudflare Pages' : 'Review Cloudflare publish'}
        </Button>
        <Button variant="secondary" disabled={busy} onPress={() => void run('status')}>Check Cloudflare status</Button>
      </div>
    </>}
    {error && <div role="alert"><Notice tone="danger">{error}</Notice></div>}
    {result && <p role="status">{phases[result.phase]} {result.live && result.url &&
      <a href={result.url} rel="noreferrer" target="_blank">{result.url}</a>}</p>}
  </section>;
}
