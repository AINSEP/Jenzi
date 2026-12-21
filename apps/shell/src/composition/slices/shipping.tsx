import { ShippingConnections, SourceDownload, type ShippingConnectionsPort } from '@jenzi/shipping/react';
import { invoke, toolActionNotice } from '../../shared/api';
import { usePublishedUrls, useSourcePushReceipt } from './shipping.hooks';

export type { CloudflareConnection, CloudflarePlan, CloudflareStatus, ShippingBackupPort, ShippingConnectionsPort } from '@jenzi/shipping/react';

export function FullSourceDownload({ id }: { id: string }) {
  return <SourceDownload webOnly={false} download={() => invoke('shipping.download', { id })} />;
}

export function WorkspacePublication({ id, mobile }: { id: string; mobile: boolean }) {
  const urls = usePublishedUrls(id);
  return <div className="workspace-publication">
    {urls.length > 0 && <span>Published at</span>}
    {urls.map(url => <a className="text-link" key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
    {mobile && <FullSourceDownload id={id} />}
    <SourceDownload webOnly download={() => invoke('shipping.download', { id, webOnly: true })} />
  </div>;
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
