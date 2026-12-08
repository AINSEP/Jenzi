import { ShippingView, type ShippingConnectionsPort } from '@jenzi/shipping/react';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';
import { ToolConfirmationCard } from '../../features/chat/tool-confirmation';
import { useShippingPush } from './shipping.hooks';

export type { ShippingBackupPort, ShippingConnectionsPort } from '@jenzi/shipping/react';

export function ShippingPage({ id, appName }: { id: string; appName: string }) {
  const push = useShippingPush(id);
  const connectionPort: ShippingConnectionsPort = {
    listProviders: () => invoke('shipping.providers', { id }),
    listCredentials: () => invoke('shipping.connections', { id }),
    createCredential: ({ connection }) => invoke('shipping.credential_save', { id, ...connection }),
    updateCredential: ({ id: credentialId, input }) => invoke('shipping.credential_save', { id, credentialId, ...input.connection }),
  };
  return <ShippingView id={id} appName={appName} port={connectionPort} backup={push.port}
    header={<PageHeader title="Ship" description="Download the saved source or push it to a private GitHub repository." />}
    download={() => invoke('shipping.download', { id })}
    confirmation={push.confirmation && <ToolConfirmationCard key={push.confirmation.token} {...push.confirmation} onClose={push.close} />} />;
}
