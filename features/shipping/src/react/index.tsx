import { Button, Notice, SecretInput as KitSecretInput } from '@jini-ai/ui-kit/react';
import { AdminKitProvider, type AdminKit } from '@jini-ai/admin/react/kit';
import { ProvidersTab } from '@jini-ai/devops/source-control/react/ProvidersTab';
import { fieldHelpText, fieldNameHandleSegment } from '@jini-ai/devops/deploy/react/rules';
import { SecretInput } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import { LINE_ICON } from '@jini-ai/admin/shell/components/line-icon';
import { asciiSlug } from '@jini-ai/admin/shell/lib/ascii-slug';
import { VIEWER_TIME_ZONE } from '@jini-ai/admin/shell/lib/viewer-time-zone';
import { Icon } from '@jini-ai/ui';
import { FetchQueryProvider, useFetchQuery } from '@jini-ai/ui/fetch-query';
import { GitBackupCard } from '@jini-ai/admin/screens/import-export/GitBackupCard';
import { agentHandle } from '@jini-ai/core/agent-handles';
import { sourceText, useShippingBackup, useSourceDownload, useShippingConnections, type ShippingBackupPort, type ShippingConnectionsPort } from './hooks';
export type { ShippingBackupPort, ShippingConnectionsPort } from './hooks';
import './tovu.css';

export function SourceDownload({ download }: { download: () => Promise<{ url: string; filename: string }> }) {
  const state = useSourceDownload(download);
  return <section className="site-transfer" aria-labelledby="ship-source">
    <h2 className="site-transfer-subtitle" id="ship-source">Source ZIP</h2>
    <p className="site-transfer-lead">Download the saved React source and exact dependency pins as a runnable Vite project.</p>
    <div className="site-export-actions">
      <Button variant="primary" disabled={state.busy} aria-busy={state.busy} onPress={() => void state.start()}>
        {state.busy ? 'Preparing ZIP…' : 'Download ZIP'}
      </Button>
    </div>
    {state.error && <div role="alert"><Notice tone="danger">{state.error}</Notice></div>}
  </section>;
}

const noTokenPreview = () => null;
// Host the slots used by this panel. The package facades carry separate React CSS type pins.
const credentialKit = { components: { SecretInput: KitSecretInput }, query: { useFetchQuery } } as unknown as AdminKit;

export function ShippingConnections(props: { port: ShippingConnectionsPort; backup: ShippingBackupPort }) {
  return <AdminKitProvider kit={credentialKit}><FetchQueryProvider>
    <ConnectedShip {...props} />
  </FetchQueryProvider></AdminKitProvider>;
}

function ConnectedShip({ port, backup }: Parameters<typeof ShippingConnections>[0]) {
  const credentials = useShippingConnections(port);
  const source = credentials.rows?.find(row => row.providerId === 'github')?.saved;
  return <><section className="site-transfer" aria-labelledby="ship-connections">
    <h2 className="site-transfer-subtitle" id="ship-connections">GitHub connections</h2>
    <p className="site-transfer-lead">Use a separate fine-grained access token for each repository. Saving verifies access without writing to GitHub.</p>
      <ProvidersTab useAdminLocaleHook={() => 'en'} useSourceControlCredentialsHook={() => credentials}
        navigate={() => document.getElementById('ship-connections')?.scrollIntoView()}
        viewerTimeZone={VIEWER_TIME_ZONE} CredentialHint={noTokenPreview} kit={{ SecretInput, Icon }} lineIcon={LINE_ICON}
        fieldHelpText={fieldHelpText} fieldNameHandleSegment={({ fieldName }) => fieldNameHandleSegment({ fieldName, asciiSlug })}
        copy={{ providersRegionLabel: 'Connect GitHub for this app', storedTokenHint: 'Stored encrypted. Jenzi never displays the saved token.' }} />
  </section>
    {source && <ShippingBackup port={backup} saved={source} />}
  </>;
}

function ShippingBackup({ port, saved }: { port: ShippingBackupPort; saved: Parameters<typeof useShippingBackup>[1] }) {
  const controller = useShippingBackup(port, saved);
  return <GitBackupCard controller={controller} t={sourceText} agentHandle={agentHandle} />;
}
