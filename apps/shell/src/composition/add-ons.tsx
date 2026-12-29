import { lazy, Suspense } from 'react';
import type { AdminShellPanel } from '@jini-ai/admin/react/shell';
import { navigation } from '../app/history.hooks';
import { pagePaths } from '../shared/shell-pages';
import { AgentPluginsPage } from './slices/agent-plugins';

export type { AgentPluginFile, AgentPluginFileInput, AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginToolRow } from '@jenzi/agent-plugins';
export type { PluginPackage, PluginSummary } from '@jenzi/plugins';

const Skills = lazy(() => import('./slices/skills').then(({ SkillsPage }) => ({ default: SkillsPage })));
const Connectors = lazy(() => import('./slices/connectors').then(({ ConnectorsPage }) => ({ default: ConnectorsPage })));
const Integrations = lazy(() => import('./slices/integrations').then(({ IntegrationsPage }) => ({ default: IntegrationsPage })));
const PluginsPanel = lazy(() => import('./slices/plugins').then(({ PluginsPanel }) => ({ default: PluginsPanel })));
const group = 'Add-ons';

/** Keeps a page's tab in its address. A change that finishes after the owner left the page is dropped. */
const tabWriter = (path: string) => (tab: string) => {
  const [current, search] = navigation.readRoute({ base: '' }).split('?');
  if (current !== path) return;
  const query = new URLSearchParams(search);
  query.set('tab', tab);
  navigation.navigate({ base: '', routePath: path + '?' + query }, { replace: true });
};
const writeConnectorsTab = tabWriter(pagePaths.connectors);
const writePluginsTab = tabWriter(pagePaths.plugins);
const writeAgentPluginsTab = tabWriter(pagePaths['agent-plugins']);

export function buildAddOnPanels({ focusedPlugin, requestedTab, onRefresh, loadingLabel }: {
  focusedPlugin?: string; requestedTab: string | null; onRefresh: (listener: () => void) => () => void; loadingLabel: string;
}): AdminShellPanel[] {
  return [
    { id: 'plugins', description: 'Manage local plugins and open their views',
      nav: { label: 'Plugins', group, order: 40 },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><PluginsPanel focusedId={focusedPlugin} requestedTab={requestedTab} onTabChange={writePluginsTab} onRefresh={onRefresh} /></Suspense> },
    { id: 'agent-plugins', description: 'Manage Agent plugins and inspect skill packages',
      nav: { label: 'Agent plugins', group, order: 41 },
      render: () => <AgentPluginsPage requestedTab={requestedTab} onTabChange={writeAgentPluginsTab} onRefresh={onRefresh} /> },
    { id: 'skills', description: 'Manage the skills available to your agents',
      nav: { label: 'Skills', group, order: 42 },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><Skills /></Suspense> },
    { id: 'connectors', description: 'Find connectors and manage their tool access',
      nav: { label: 'Connectors', group, order: 43 },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><Connectors tab={requestedTab} onTabChange={writeConnectorsTab} /></Suspense> },
    { id: 'integrations', description: 'Manage application integrations',
      nav: { label: 'Integrations', group, order: 44 },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><Integrations /></Suspense> },
  ];
}
