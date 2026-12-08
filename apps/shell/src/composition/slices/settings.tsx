import type { ComponentProps } from 'react';
import { useT } from '@jini-ai/ui';
import { Notice } from '@jini-ai/ui-kit/react';
import { useExecutionSettings } from '@jenzi/ai-providers/react';
import { SettingsExecution } from '@jenzi/ai-providers/react/settings';
import { Settings } from '@jenzi/settings/react';
import { version } from '../../../package.json';
import { invoke } from '../../shared/api';
import { PageHeader } from '../../shared/PageHeader';
import { pagePaths, settingsTab } from '../../shared/shell-pages';

export { dictionaries, initialLocale, localePersistence, translateShell, useInterfaceSettings } from '@jenzi/settings/react';

const listAgents = (rescan: boolean) => invoke('agent.inventory', { rescan });

function LocalAgents() {
  const t = useT();
  const settings = useExecutionSettings();
  return <>
    {settings.loadError && <Notice>{settings.loadError}</Notice>}
    {settings.saveState.status === 'error' && <Notice>{t('Could not save execution settings.')}</Notice>}
    {settings.value && <SettingsExecution value={settings.value} onChange={settings.onChange} list={listAgents} />}
  </>;
}

export function SettingsPage({ interfaceSettings, tab, replaceRoute }: {
  interfaceSettings: ComponentProps<typeof Settings>['interfaceSettings']; tab: string | null;
  replaceRoute: (routePath: string) => void;
}) {
  const t = useT();
  const activeTab = settingsTab(tab) ?? 'language';
  // The owner or agent can link directly to a Settings tab without adding history entries on click.
  const onSelectTab = (id: string) => {
    const next = settingsTab(id);
    if (next && next !== activeTab) replaceRoute(`${pagePaths.settings}?tab=${next}`);
  };
  return <Settings interfaceSettings={interfaceSettings} activeTab={activeTab} onSelectTab={onSelectTab}
    version={version} t={t} execution={<LocalAgents />} Header={PageHeader} />;
}
