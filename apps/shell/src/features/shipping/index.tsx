import { SourceDownload, ShippingConnections, type ShippingConnectionsPort } from '@jenzi/shipping/react';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';
import { ToolConfirmationCard } from '../chat/tool-confirmation';
import { useShippingPush } from './hooks';

export function ShippingPage({ id, appName }: { id: string; appName: string }) {
  const push = useShippingPush(id);
  const connectionPort: ShippingConnectionsPort = {
    listProviders: () => invoke('shipping.providers', { id }),
    listCredentials: () => invoke('shipping.connections', { id }),
    createCredential: ({ connection }) => invoke('shipping.credential_save', { id, ...connection }),
    updateCredential: ({ id: credentialId, input }) => invoke('shipping.credential_save', { id, credentialId, ...input.connection }),
  };
  return <section className="jini-page jenzi-ship">
    <PageHeader title="Ship" description="Download the saved source or push it to a private GitHub repository." />
    <SourceDownload key={id} download={() => invoke('shipping.download', { id })} />
    <ShippingConnections key={id + ':connections'} port={connectionPort} backup={push.port} appName={appName} />
    {push.confirmation && <ToolConfirmationCard key={push.confirmation.token} {...push.confirmation} onClose={push.close} />}
  </section>;
}
