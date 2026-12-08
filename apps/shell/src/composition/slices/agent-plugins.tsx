import { AgentPluginsPanel, createInvokeClient } from '@jenzi/agent-plugins/react';
import { useT } from '@jini-ai/ui';
import { PluginKit } from './plugin-kit';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';

const client = createInvokeClient(invoke);

export function AgentPluginsPage({ onRefresh }: { onRefresh: (listener: () => void) => () => void }) {
  const t = useT();
  return <section className="jini-page jenzi-plugins-page">
    <PageHeader kicker={t('Add-ons')} title={t('Agent plugins')} description={t('Manage portable skill packages for Jenzi.')} />
    <PluginKit><AgentPluginsPanel client={client} onRefresh={onRefresh} /></PluginKit>
  </section>;
}
