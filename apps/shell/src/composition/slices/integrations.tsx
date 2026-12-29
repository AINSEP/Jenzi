import { useT } from '@jini-ai/ui';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { pagePaths } from '../../shared/shell-pages';

export function IntegrationsPage() {
  const t = useT();
  return <section className="jini-page integrations-page">
    <PageHeader kicker={t('Add-ons')} title={t('Integrations')} description={t('Connect Jenzi to outside services through MCP connectors.')} />
    <a className="jini-btn jini-btn-secondary integrations-link" href={pagePaths.connectors}>{t('Manage MCP connectors')}</a>
  </section>;
}
