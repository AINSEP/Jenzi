// jini-first: glue — Bind the shared connector UI to the local roster and its tool grants.
import { AdminApiError } from '@jini-ai/core/admin-runtime';
import { createIntegrationsApi } from '@jini-ai/admin/screens/integrations/api/integrations-api';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { listingFromUrl, readCuratedConfig } from '@jini-ai/connectors/catalog';
import type { ConnectorInstaller, ConnectorsCopy, InstalledConnector } from '@jini-ai/connectors/ports';
import { ConnectorCard, ConnectorsPage as ConnectorBrowser, connectorsTab, type ConnectorCardProps, type ConnectorsTab } from '@jini-ai/connectors/react';
import { Dialog, Switch } from '@jini-ai/ui-kit/react';
import { integrationsWorkspaceId } from '@jenzi/integrations/scope';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import { bindIntegrationsPanel } from '@jenzi/integrations/react';
import { adminRequest } from '../../shared/api';
import { connectorContentTabs, connectorTabs, pagePaths } from '../../shared/shell-pages';
import directory from '../../shared/connector-directory.json' with { type: 'json' };
import '@jini-ai/connectors/react/styles.css';

const request: Parameters<typeof createIntegrationsApi>[0]['request'] = ({ path }, { init } = {}) => adminRequest({
  path, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
});
const api = createIntegrationsApi({ request, workspaceId: integrationsWorkspaceId });
const ExternalMcp = bindIntegrationsPanel(request);
const roster = async () => (await api.listExternalMcpServers()).servers;
type Server = Awaited<ReturnType<typeof roster>>[number];

const externalUrl = pagePaths.connectors + '?tab=' + connectorTabs.external;
const copy: ConnectorsCopy = {
  pageTitle: 'Connectors', settingsLink: externalUrl, settingsLabel: 'External MCP',
  searchPlaceholder: 'Search the public registry', showCommunityLabel: 'Show community connectors',
  pasteUrlLabel: 'Server URL', urlPlaceholder: 'https://example.com/mcp',
  connectAction: 'Connect', connectingAction: 'Connecting…', connectedStatus: 'Added',
  needsAuthStatus: 'Sign in under External MCP', disconnectAction: 'Remove',
  verifiedBadge: 'Verified', communityBadge: 'Community', emptyState: 'No connectors found',
  loadingState: 'Loading…', errorState: 'Could not load connectors.', invalidUrl: 'Enter an HTTPS address.',
};
const kit = { Dialog, Switch };
const marketplace = { fetchEndpoint: globalThis.fetch.bind(globalThis) };
const { listings: curated, problems } = readCuratedConfig(directory);

function asInstalled(server: Server & { url: string }): InstalledConnector {
  const auth = server.authMode === 'oauth' ? 'oauth' : 'none';
  const needsSignIn = auth === 'oauth' && !server.oauth.hasStoredToken;
  return { id: server.serverId, title: server.label || server.serverId, transport: 'remote', url: server.url, auth,
    status: server.enabled ? (needsSignIn ? 'needs_auth' : 'connected') : 'disabled' };
}

async function getOrAdd(url: string, label: string) {
  const existing = (await roster()).find(row => row.url === url);
  // Reusing the saved row preserves access decisions and credentials.
  if (existing) return existing;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  const suffix = Array.from(new Uint8Array(hash, 0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
  const serverId = 'mcp-' + suffix;
  try {
    const { server } = await api.saveExternalMcpServer({ serverId, body: {
      // Require creation so a simultaneous Add cannot clear an existing row’s grants.
      expectedVersion: 0, label: label.slice(0, 80), url, transport: 'streamable_http', enabled: true,
      // Naming neither tool list turns every tool on. An empty string would save a cleared list.
      command: '', args: '',
    } });
    return server;
  } catch (error) {
    // Another window may have saved this endpoint while this dialog was open.
    if (error instanceof AdminApiError && error.status === 409) {
      const saved = (await roster()).find(row => row.serverId === serverId && row.url === url);
      if (saved) return saved;
    }
    throw error;
  }
}

const installer: ConnectorInstaller = {
  async list() {
    return (await roster()).flatMap(server => server.url ? [asInstalled({ ...server, url: server.url })] : []);
  },
  async connect(input) {
    const listing = 'listing' in input ? input.listing : listingFromUrl(input);
    // Registry entries can describe local commands, which this roster cannot install.
    if (!listing.remoteUrl) throw new Error('Choose a connector with an HTTPS endpoint.');
    const url = new URL(listing.remoteUrl).href;
    const server = await getOrAdd(url, listing.title);
    const { status } = asInstalled({ ...server, url });
    return { status: status === 'disabled' || status === 'needs_auth' ? status : 'connected', serverId: server.serverId };
  },
  async disconnect() {
    // The existing roster owns the confirmation and removal of saved servers.
    throw new Error('Remove saved servers under External MCP.');
  },
};

function ManageCard(props: ConnectorCardProps) {
  return <ConnectorCard {...props} installedId={undefined}
    onConnect={props.state === 'needs_auth' ? undefined : props.onConnect}
    actions={props.installedId ? <a href={externalUrl}>Manage server</a> : props.actions} />;
}

const tabs: readonly ConnectorsTab[] = [
  { id: connectorTabs.external, label: 'External MCP', render: () => <FetchQueryProvider><ExternalMcp /></FetchQueryProvider> },
  { ...connectorsTab, id: connectorTabs.discover, label: 'Find connectors' },
  ...connectorContentTabs.map(({ id, label, title, content }) => ({
    id, label, render: () => <section><h2>{title}</h2><p>{content}</p></section>,
  })),
];
const components = { Card: ManageCard };

export function ConnectorsPage({ tab, onTabChange }: { tab: string | null; onTabChange: (tab: string) => void }) {
  return <section className="jini-page integrations-page">
    <PageHeader kicker="Add-ons" title="Connectors" />
    <ConnectorBrowser tabs={tabs} tabId={tab ?? connectorTabs.external} onTabChange={onTabChange}
      copy={copy} kit={kit} curated={curated} curatedProblems={problems} marketplace={marketplace} installer={installer} components={components}
      showTitle={false} showSettingsLink={false} />
  </section>;
}
