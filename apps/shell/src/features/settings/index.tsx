import type { ReactNode } from 'react';
import { agentHandle } from '@jini-ai/core/agent-handles';
import { UserInterfaceSettingsPanel, type UserInterfaceSettingsPanelTab } from '@jini-ai/admin/screens/settings/UserInterfaceSettingsPanel';
import { AgentIcon, LanguageTab, RemixIcon, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button } from '@jini-ai/ui-kit/react';
import '@jini-ai/admin/screens/settings/user-interface-settings.css';
import './settings.css';
import { PageHeader } from '../../shared/PageHeader';
import type { SettingsTab } from '../../shared/shell-pages';
import { version } from '../../../package.json';
import { locales, useLanguage, useLocalAgents, useSettingsTab } from './hooks';

const useInterfaceTab = (settings: UserInterfaceSettingsPanelTab) => settings;

function LocalAgents() {
  const t = useT();
  const a = useLocalAgents();
  return <section className="jini-settings-section">
    <div className="jini-settings-section-card">
      <Button variant="secondary" disabled={a.busy} onPress={a.rescan}>{t('Rescan local agents')}</Button>
      {a.busy && <p role="status">{t('Checking local agents…')}</p>}
      {a.error && <p role="alert">{t(a.error)}</p>}
      {a.agents.map(agent => <div className="jini-settings-section-row" key={agent.id}>
        <span><AgentIcon id={agent.id} size={18} /> {agent.name}</span>
        <strong>{t(agent.available ? 'Installed' : 'Not found')}</strong>
      </div>)}
    </div>
  </section>;
}

const tabs: readonly { id: SettingsTab; label: string; icon: string }[] = [
  { id: 'language', label: 'Language', icon: 'translate-2' },
  { id: 'interface', label: 'User interface', icon: 'palette-line' },
  { id: 'agents', label: 'AI agent', icon: 'robot-2-line' },
  { id: 'about', label: 'About', icon: 'information-line' },
];

/** Tovu's settings layout: a page header, one row of tabs, then the open tab's body. */
export function Settings({ interfaceSettings, tab, replaceRoute }: {
  interfaceSettings: UserInterfaceSettingsPanelTab; tab: string | null; replaceRoute: (routePath: string) => void;
}) {
  const t = useT();
  const { locale, select } = useLanguage();
  const settingsTab = useSettingsTab({ tab, replaceRoute });
  const bodies: Record<SettingsTab, ReactNode> = {
    language: <LanguageTab locales={locales} selectedLocale={locale} onSelectLocale={select} />,
    interface: <section className="jini-settings-section">
      <div className="jini-settings-section-card">
        <span className="jini-field-label">{t('Theme')}</span>
        <p>{t('Design system, color mode, font and accent colour live on the Appearance page.')}</p>
        <a className="text-link" href="/appearance">{t('Open Appearance')} <RemixIcon name="arrow-right-line" size={16} /></a>
      </div>
      <UserInterfaceSettingsPanel slice={interfaceSettings} locale={locale} useUserInterfaceTabHook={useInterfaceTab} agentHandle={agentHandle} />
    </section>,
    agents: <LocalAgents />,
    about: <section className="jini-settings-section"><div className="jini-settings-section-card">
      <span className="jini-field-label">{t('Version')}</span><strong>{version}</strong>
    </div></section>,
  };
  const active = tabs.find(item => item.id === settingsTab.active) ?? tabs[0];
  return <section className="jini-page jenzi-settings">
    <PageHeader kicker={t('Settings')} title={t('Jenzi settings')}
      description={t('Language, interface and the local AI agent for Jenzi on this computer.')} />
    <TabBar ariaLabel={t('Settings sections')} activeId={settingsTab.active} onChange={settingsTab.select}
      tabs={tabs.map(item => ({ id: item.id, label: t(item.label), icon: <RemixIcon name={item.icon} size={16} /> }))} />
    <div className="jenzi-settings-body" role="tabpanel" aria-label={t(active.label)}>{bodies[settingsTab.active]}</div>
  </section>;
}
