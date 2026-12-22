import type { ComponentProps } from 'react';
import { AgentPluginsPanel, createInvokeClient } from '@jenzi/agent-plugins/react';
import { useT } from '@jini-ai/ui';
import { PluginKit } from './plugin-kit';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { invoke } from '../../shared/api';

const client = createInvokeClient(invoke);

export function AgentPluginsPage(props: Pick<ComponentProps<typeof AgentPluginsPanel>, 'onRefresh' | 'requestedTab' | 'onTabChange'>) {
  const t = useT();
  return <section className="jini-page jenzi-plugins-page">
    <PageHeader kicker={t('Add-ons')} title={t('Agent plugins')} description={t('Manage portable skill packages for Jenzi.')} />
    <PluginKit><AgentPluginsPanel {...props} client={client} /></PluginKit>
  </section>;
}
