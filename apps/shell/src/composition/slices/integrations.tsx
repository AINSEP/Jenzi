import { PageHeader } from '@jini-ai/admin/react/shell';
import { pagePaths } from '../../shared/shell-pages';

export function IntegrationsPage() {
  return <section className="jini-page integrations-page">
    <PageHeader kicker="Add-ons" title="Integrations" />
    <a className="text-link" href={pagePaths.connectors}>Manage MCP connectors</a>
  </section>;
}
