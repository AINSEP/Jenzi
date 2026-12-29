import { ShippingConnections, SourceDownload, type ShippingConnectionsPort } from '@jenzi/shipping/react';
import { invoke, toolActionNotice } from '../../shared/api';
import { usePublishedUrls, useSourcePushReceipt } from './shipping.hooks';

export type { CloudflareConnection, CloudflarePlan, CloudflareStatus, ShippingBackupPort, ShippingConnectionsPort } from '@jenzi/shipping/react';

/** Where the app is published, for the workspace status bar. */
export function PublishedLinks({ id }: { id: string }) {
  const urls = usePublishedUrls(id);
  return urls.length > 0 ? <div className="workspace-publication">
    <span>Published at</span>
    {urls.map(url => <a className="text-link" key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
  </div> : null;
}

/** The source ZIPs behind "Download source…": the web ZIP for a web app, the whole source for a phone or linked app. */
export function SourceDownloads({ id, web, full }: { id: string; web: boolean; full: boolean }) {
  return <>
    {full && <SourceDownload describeFailure={toolActionNotice} webOnly={false} download={() => invoke('shipping.download', { id })} />}
    {web && <SourceDownload describeFailure={toolActionNotice} webOnly download={() => invoke('shipping.download', { id, webOnly: true })} />}
  </>;
}

export function PublishingDestinations({ id, web }: { id: string; web: boolean }) {
  const { receipt, pagesReceipt } = useSourcePushReceipt(id);
  const connectionPort: ShippingConnectionsPort = {
    listProviders: () => invoke('shipping.providers', { id }),
    listCredentials: () => invoke('shipping.connections', { id }),
    createCredential: ({ connection }) => invoke('shipping.credential_save', { id, providerId: connection.providerId, repository: connection.repository }),
    updateCredential: ({ id: credentialId, input: { connection } }) => invoke('shipping.credential_save', {
      id, credentialId, providerId: connection?.providerId, repository: connection?.repository,
    }),
  };
  return <ShippingConnections describeFailure={toolActionNotice} web={web} port={connectionPort} receipt={receipt} pagesReceipt={pagesReceipt}
    cloudflare={{ connection: signal => invoke('shipping.cloudflare_connection', { id }, signal),
      save: input => invoke('shipping.cloudflare_save', { id, ...input }) }} />;
}
