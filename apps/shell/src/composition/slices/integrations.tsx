import { bindIntegrationsPanel } from '@jenzi/integrations/react';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import { adminRequest } from '../../shared/api';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { PluginKit } from './plugin-kit';

const Panel = bindIntegrationsPanel(({ path }, { init } = {}) => adminRequest({
  path, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
}));

export function IntegrationsPage() {
  return <section className="jini-page integrations-page">
    <PageHeader kicker="Add-ons" title="Integrations" />
    <PluginKit><FetchQueryProvider><Panel /></FetchQueryProvider></PluginKit>
  </section>;
}
