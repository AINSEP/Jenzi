import type { ReactNode } from 'react';
import { Button, Notice, SecretInput as KitSecretInput } from '@jini-ai/ui-kit/react';
import { AdminKitProvider, type AdminKit } from '@jini-ai/admin/react/kit';
import { FetchQueryProvider, useFetchQuery } from '@jini-ai/ui/fetch-query';
import { PublishRunResult } from '@jini-ai/devops/deploy/react';
import { GitBackupCard } from '@jini-ai/admin/screens/import-export/GitBackupCard';
import { agentHandle } from '@jini-ai/core/agent-handles';
import { CloudflarePages, type CloudflarePort } from './cloudflare';
export type { CloudflarePort } from './cloudflare';
export type { CloudflareConnection, CloudflarePlan, CloudflareStatus } from '../receipt';
import type { CloudflareStatus, SourcePushReceipt } from '../receipt';
import { usePages, type PagesPort, sourceText, useShippingBackup, useSourceDownload, useShippingConnections, githubSlots, type ShippingBackupPort, type ShippingConnectionsPort } from './hooks';
export type { ShippingBackupPort, ShippingConnectionsPort } from './hooks';
export { watchSourcePushReceipt, type SourcePushReceipt } from '../receipt';
import './tovu.css';

export function ShippingView({ id, appName, secretsHref, header, download, port, backup, pages, cloudflare, pagesReceipt, confirmation, receipt }: {
  id: string; appName: string; secretsHref: string; header: ReactNode; download: Parameters<typeof SourceDownload>[0]['download'];
  port: ShippingConnectionsPort; backup: ShippingBackupPort; pages: PagesPort; cloudflare: CloudflarePort; pagesReceipt?: CloudflareStatus; confirmation?: ReactNode; receipt?: SourcePushReceipt;
}) {
  return <section className="jini-page jenzi-ship">
    {header}
    <SourceDownload key={id} download={download} />
    {receipt && <div role="status" aria-label="Source push receipt"><Notice tone="success">
      <p>Source pushed to {receipt.repository} · {receipt.branch}.</p>
      <p>Source revision <code>{receipt.revision}</code></p>
      <a href={receipt.commitUrl} target="_blank" rel="noreferrer">View commit {receipt.commitSha}</a>
    </Notice></div>}
    <ShippingConnections key={id + ':connections'} port={port} backup={backup} appName={appName} secretsHref={secretsHref} />
    <Pages key={id + ':pages'} port={pages} />
    <AdminKitProvider kit={credentialKit}><CloudflarePages key={id + ':cloudflare'} port={cloudflare} receipt={pagesReceipt} /></AdminKitProvider>
    {confirmation}
  </section>;
}

export function SourceDownload({ download }: { download: () => Promise<{ url: string; filename: string }> }) {
  const state = useSourceDownload(download);
  return <section className="site-transfer" aria-labelledby="ship-source">
    <h2 className="site-transfer-subtitle" id="ship-source">Source ZIP</h2>
    <p className="site-transfer-lead">Ship exports only the web face and its shared code. Download the saved React source and exact dependency pins as a runnable Vite project.</p>
    <div className="site-export-actions">
      <Button variant="primary" disabled={state.busy} aria-busy={state.busy} onPress={() => void state.start()}>
        {state.busy ? 'Preparing ZIP…' : 'Download ZIP'}
      </Button>
    </div>
    {state.error && <div role="alert"><Notice tone="danger">{state.error}</Notice></div>}
  </section>;
}

// Host the slots used by this panel. The package facades carry separate React CSS type pins.
const credentialKit = { components: { SecretInput: KitSecretInput }, query: { useFetchQuery } } as unknown as AdminKit;

export function ShippingConnections(props: { port: ShippingConnectionsPort; backup: ShippingBackupPort; appName: string; secretsHref: string }) {
  return <AdminKitProvider kit={credentialKit}><FetchQueryProvider>
    <ConnectedShip {...props} />
  </FetchQueryProvider></AdminKitProvider>;
}

function ConnectedShip({ port, backup, appName, secretsHref }: Parameters<typeof ShippingConnections>[0]) {
  const connections = useShippingConnections(port);
  const source = connections.saved('github');
  return <><section className="site-transfer" aria-labelledby="ship-connections">
    <h2 className="site-transfer-subtitle" id="ship-connections">GitHub connections</h2>
    <p className="site-transfer-lead">Name the repository for each. Ship checks access with your GitHub token from the Secrets page and never writes to GitHub while checking.</p>
    {connections.tokenSaved === false && <div role="status"><Notice tone="warning">
      <p>Add your GitHub token on the Secrets page first. It has step-by-step help.</p>
      <a className="text-link" href={secretsHref}>Open Secrets</a>
    </Notice></div>}
    {connections.errors.load && <div role="alert"><Notice tone="danger">{connections.errors.load}</Notice></div>}
    <div className="source-control-rows">{connections.rows && githubSlots.map(slot => {
      const connected = connections.saved(slot.providerId);
      const inputId = 'ship-repository-' + slot.providerId;
      return <div className="source-control-row" key={slot.providerId} role="group" aria-label={slot.title}>
        {connected
          ? <p><strong>{slot.title}</strong> connected to <code>{connected.repository}</code> as {connected.account}. Uses your GitHub token from Secrets.</p>
          : <h3 className="source-control-row-title">Connect {slot.title}</h3>}
        <div className="jini-field">
          <label className="jini-field-label" htmlFor={inputId}>Repository (owner/name)</label>
          <input id={inputId} className="jini-input" autoComplete="off" maxLength={140} disabled={Boolean(connections.busy)}
            value={connections.drafts[slot.providerId] ?? ''} onChange={event => connections.setDraft(slot.providerId, event.target.value)} />
          <p className="field-hint">{slot.hint}</p>
        </div>
        <div className="site-export-actions">
          <Button variant="primary" pending={connections.busy === slot.providerId}
            disabled={Boolean(connections.busy) || !(connections.drafts[slot.providerId] ?? '').trim() || connections.tokenSaved === false}
            onPress={() => void connections.save(slot.providerId)}>{connected ? 'Verify and replace' : 'Verify and save'}</Button>
        </div>
        {connections.errors[slot.providerId] && <div role="alert"><Notice tone="danger">{connections.errors[slot.providerId]}</Notice></div>}
      </div>;
    })}</div>
  </section>
    {source && <ShippingBackup port={backup} saved={source} appName={appName} />}
  </>;
}

function ShippingBackup({ port, saved, appName }: { port: ShippingBackupPort; saved: Parameters<typeof useShippingBackup>[1]; appName: string }) {
  const controller = useShippingBackup(port, saved);
  const { phase, plan, progress } = controller;
  // Jini 0.7.8 renders the site folder inline and has no plan-summary slot. Only the
  // app-specific review changes here. The kit hook still owns every action and transition.
  if (plan && (phase === 'planned' || phase === 'pushing')) {
    const pushing = phase === 'pushing';
    return <section className="jini-card jini-import-export-card jini-import-export-card-wide" aria-labelledby="import-export-git-backup-title"
      {...agentHandle({ handle: 'import-export-git-backup-card' }, { role: 'region', label: 'Push source to GitHub' })}>
      <h2 id="import-export-git-backup-title" className="jini-card-title">{sourceText('Git backup')}</h2>
      <p className="jini-card-lead">{sourceText('Commit this site to a private Git repository.')}</p>
      <ul className="jini-import-export-git-backup-facts">
        <li><strong>{plan.repository}</strong> · {plan.branch}</li>
        <li>{plan.folderExists ? 'Replaces the folder for' : 'Creates a folder for'} {appName}.</li>
        <li>{plan.fileCount} files, {plan.totalSize}</li>
        {plan.skipped.length > 0 && <li>{plan.skipped.length} skipped</li>}
      </ul>
      <details className="jenzi-ship-push-details">
        <summary>Details</summary>
        <dl><dt>Folder</dt><dd><code>{plan.folder}</code></dd></dl>
      </details>
      {pushing && progress && <p className="jini-field-hint" role="status">Uploaded {progress.filesDone} of {progress.filesTotal} files…</p>}
      <div className="jini-import-export-git-backup-actions">
        <Button variant="primary" agentHandle="import-export-git-backup-push" disabled={pushing} pending={pushing} onPress={() => void controller.pushBackup()}>
          {sourceText(pushing ? 'Pushing…' : 'Push backup')}
        </Button>
        {!pushing && <Button variant="secondary" agentHandle="import-export-git-backup-cancel" onPress={controller.reset}>Cancel</Button>}
      </div>
    </section>;
  }
  return <GitBackupCard controller={controller} t={sourceText} agentHandle={agentHandle} />;
}

function Pages({ port }: { port: PagesPort }) {
  const { plan, result, busy, error, cancelled, run } = usePages(port);
  return <section className="site-transfer" aria-labelledby="ship-pages">
    <h2 className="site-transfer-subtitle" id="ship-pages">GitHub Pages</h2>
    <p className="site-transfer-lead">Publish the saved web app to a public repository. Approval replaces the contents of the existing gh-pages branch and enables Pages if needed.</p>
    {plan && <p>{plan.repository} · gh-pages · {plan.url}<br />Revision <code>{plan.revision}</code></p>}
    <div className="site-export-actions">
      <Button variant="primary" disabled={busy} onPress={() => void run(plan ? 'publish' : 'plan')}>
        {plan ? 'Publish to Pages' : 'Review Pages publish'}
      </Button>
      <Button variant="secondary" disabled={busy} onPress={() => void run('status')}>Check Pages status</Button>
    </div>
    {busy && <p role="status">Waiting for approval or GitHub…</p>}
    {error && <div role="alert"><Notice tone="danger">{error}</Notice></div>}
    {result && <div role="status">{result.live && result.url
      ? <PublishRunResult run={{ status: 'completed', result: { ok: true, url: result.url } }}
          classes={{ success: 'site-transfer-lead', error: 'jini-field-hint' }} publishedLabel="Live on GitHub Pages"
          linkHandle="ship-pages-site" linkLabel="Open live site" />
      : cancelled ? 'Publication cancelled.' : result.published ? 'Submitted to GitHub. Check again to verify the live site.' : 'No Pages publication in this session.'}
      {result.revision && <p>Revision <code>{result.revision}</code></p>}
    </div>}
  </section>;
}
