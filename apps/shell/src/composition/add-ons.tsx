import { lazy, Suspense } from 'react';
import type { AdminShellPanel } from '@jini-ai/admin/react/shell';
import { AgentPluginsPage } from './slices/agent-plugins';
import { PluginsPanel } from './slices/plugins';

export type { AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginToolRow } from '@jenzi/agent-plugins';
export type { PluginSummary } from '@jenzi/plugins';

const Skills = lazy(() => import('./slices/skills').then(({ SkillsPage }) => ({ default: SkillsPage })));
const Integrations = lazy(() => import('./slices/integrations').then(({ IntegrationsPage }) => ({ default: IntegrationsPage })));
const group = 'Add-ons';

export function buildAddOnPanels({ focusedPlugin, onRefresh, loadingLabel }: {
  focusedPlugin?: string; onRefresh: (listener: () => void) => () => void; loadingLabel: string;
}): AdminShellPanel[] {
  return [
    { id: 'plugins', description: 'Manage local plugins and open their views',
      nav: { label: 'Plugins', group, order: 40 },
      render: () => <PluginsPanel focusedId={focusedPlugin} onRefresh={onRefresh} /> },
    { id: 'agent-plugins', description: 'Manage Agent plugins and inspect skill packages',
      nav: { label: 'Agent plugins', group, order: 41 },
      render: () => <AgentPluginsPage onRefresh={onRefresh} /> },
    { id: 'skills', description: 'Manage the skills available to your agents',
      nav: { label: 'Skills', group, order: 42 },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><Skills /></Suspense> },
    { id: 'integrations', description: 'Manage remote MCP servers and their tool access',
      nav: { label: 'Integrations', group, order: 43, soon: true, soonPreviewable: true },
      render: () => <Suspense fallback={<p role="status">{loadingLabel}</p>}><Integrations /></Suspense> },
  ];
}
