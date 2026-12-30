import { Button, Notice } from '@jini-ai/ui-kit/react';
import { CloudflarePages } from './cloudflare';
import { useSourceDownload, useShippingConnections, githubSlots, type CloudflarePort, type DescribeShippingFailure, type ShippingConnectionsPort } from './hooks';
import type { CloudflareStatus, SkippedSourceFile, SourcePushReceipt } from '../receipt';
export type { CloudflarePort } from './hooks';
export type { CloudflareConnection, CloudflarePlan, CloudflareStatus } from '../receipt';
export type { ShippingBackupPort, ShippingConnectionsPort } from './hooks';
export { watchSourcePushReceipt, type SourcePushReceipt } from '../receipt';
import './tovu.css';

function SkippedFiles({ files }: { files?: SkippedSourceFile[] }) {
  if (!files?.length) return null;
  return <details><summary>Skipped files ({files.length})</summary>
    <ul>{files.map(({ path, reason }) => <li key={path}><code>{path}</code> {reason}</li>)}</ul>
  </details>;
}

export function SourceDownload({ download, webOnly, describeFailure }: {
  download: () => Promise<{ url: string; filename: string; skipped?: SkippedSourceFile[] }>; webOnly: boolean; describeFailure: DescribeShippingFailure;
}) {
  const state = useSourceDownload(download, describeFailure);
  return <>
    <Button variant="secondary" disabled={state.busy} aria-busy={state.busy} onPress={() => void state.start()}>
      {state.busy ? 'Preparing ZIP…' : webOnly ? 'Download web ZIP' : 'Download source ZIP'}
    </Button>
    <SkippedFiles files={state.skipped} />
    {state.error && <div role="alert"><Notice tone="danger">{state.error}</Notice></div>}
  </>;
}

export function ShippingConnections({ web, port, receipt, cloudflare, pagesReceipt, describeFailure }: {
  web: boolean; port: ShippingConnectionsPort; cloudflare: CloudflarePort;
  describeFailure: DescribeShippingFailure; receipt?: SourcePushReceipt; pagesReceipt?: CloudflareStatus;
}) {
  const connections = useShippingConnections(port, describeFailure);
  return <div className="jini-page jenzi-ship">
    {receipt?.commitUrl.startsWith('https://github.com/') && <div role="status" aria-label="Source push receipt"><Notice tone="success">
      <p>Source pushed to {receipt.repository} · {receipt.branch}.</p>
      <p>Source revision <code>{receipt.revision}</code></p>
      <SkippedFiles files={receipt.skipped} />
      <a href={receipt.commitUrl} target="_blank" rel="noreferrer">View commit {receipt.commitSha}</a>
    </Notice></div>}
    <section className="site-transfer" aria-labelledby="ship-connections">
    <h2 className="site-transfer-subtitle" id="ship-connections">GitHub connections</h2>
    <p className="site-transfer-lead">Save tokens above, then verify each repository. Ask in app chat to push all faces of the app{web ? ' or publish the web app' : ''}. You’ll review each action before it runs.</p>
    <p><a className="text-link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create a fine-grained GitHub token</a></p>
    <p className="field-hint">Add your GitHub token on the Secrets page first. Verification only checks access.</p>
    {connections.errors.load && <div role="alert"><Notice tone="danger">{connections.errors.load}</Notice></div>}
    <div className="source-control-rows">{connections.rows && githubSlots.filter(slot => web || slot.providerId === 'github').map(slot => {
      const connected = connections.saved(slot.providerId);
      const inputId = 'ship-repository-' + slot.providerId;
      return <div className="source-control-row" key={slot.providerId} role="group" aria-label={slot.title}>
        {connected
          ? <p><strong>{slot.title}</strong> connected to <code>{connected.repository}</code> as {connected.account}. Uses your GitHub token from Secrets.</p>
          : <h3 className="source-control-row-title">Connect {slot.title}</h3>}
        <div className="jini-field">
          <div className="repository-label"><label className="jini-field-label" htmlFor={inputId}>Repository (owner/name)</label>
            <small>EX: octocat/my-app</small></div>
          <input id={inputId} className="jini-input" autoComplete="off" maxLength={256} disabled={Boolean(connections.busy)}
            value={connections.drafts[slot.providerId] ?? ''} onChange={event => connections.setDraft(slot.providerId, event.target.value)} />
          <p className="field-hint">{slot.hint}</p>
        </div>
        <div className="site-export-actions">
          <Button variant="primary" pending={connections.busy === slot.providerId}
            disabled={Boolean(connections.busy) || !(connections.drafts[slot.providerId] ?? '').trim()}
            onPress={() => void connections.save(slot.providerId)}>{connected ? 'Verify and replace' : 'Verify and save'}</Button>
        </div>
        {connections.errors[slot.providerId] && <div role="alert"><Notice tone="danger">{connections.errors[slot.providerId]}</Notice></div>}
      </div>;
    })}</div>
  </section>
    {web && <CloudflarePages port={cloudflare} receipt={pagesReceipt} describeFailure={describeFailure} />}
  </div>;
}
