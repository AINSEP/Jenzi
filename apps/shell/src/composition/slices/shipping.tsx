import { ShippingView, type ShippingConnectionsPort } from '@jenzi/shipping/react';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';
import { ShellToolConfirmation } from './chat';
import { useShippingPush } from './shipping.hooks';

export type { CloudflareConnection, CloudflarePlan, CloudflareStatus, ShippingBackupPort, ShippingConnectionsPort } from '@jenzi/shipping/react';

export function ShippingPage({ id, appName }: { id: string; appName: string }) {
  const push = useShippingPush(id);
  const connectionPort: ShippingConnectionsPort = {
    listProviders: () => invoke('shipping.providers', { id }),
    listCredentials: () => invoke('shipping.connections', { id }),
    createCredential: ({ connection }) => invoke('shipping.credential_save', { id, ...connection }),
    updateCredential: ({ id: credentialId, input }) => invoke('shipping.credential_save', { id, credentialId, ...input.connection }),
  };
  return <ShippingView id={id} appName={appName} port={connectionPort} backup={push.port} pages={push.pages}
    cloudflare={push.cloudflare} pagesReceipt={push.pagesReceipt} receipt={push.receipt}
    header={<PageHeader title="Ship" description="Download source, back it up privately or publish to GitHub Pages or review a Cloudflare Pages build." />}
    download={() => invoke('shipping.download', { id })}
    confirmation={push.confirmation && <ShellToolConfirmation key={push.confirmation.token} {...push.confirmation} onClose={push.close} />} />;
}
