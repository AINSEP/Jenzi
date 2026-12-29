import type { ComponentType, ReactNode } from 'react';
import { agentHandle } from '@jini-ai/core/agent-handles';
import { UserInterfaceSettingsPanel, type UserInterfaceSettingsPanelTab } from '@jini-ai/admin/screens/settings/UserInterfaceSettingsPanel';
import { LanguageTab, RemixIcon, useWiredCopyToClipboard } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import '@jini-ai/admin/screens/settings/user-interface-settings.css';
import './settings.css';
import { locales, useLanguage } from './hooks';

export { initialLocale, localePersistence, useInterfaceSettings } from './hooks';
export { dictionaries, translateShell } from './i18n';

const useInterfaceTab = (settings: UserInterfaceSettingsPanelTab) => settings;
const tabs = [
  { id: 'language', label: 'Language', icon: 'translate-2' },
  { id: 'interface', label: 'User interface', icon: 'palette-line' },
  { id: 'agents', label: 'AI agent', icon: 'robot-2-line' },
  { id: 'storage', label: 'Storage', icon: 'hard-drive-2-line' },
  { id: 'about', label: 'About', icon: 'information-line' },
] as const;
type SettingsTab = (typeof tabs)[number]['id'];

function About({ version, t }: { version: string; t: (key: string) => string }) {
  const clipboard = useWiredCopyToClipboard();
  return <section className="jini-settings-section"><div className="jini-settings-section-card">
    <span className="jini-field-label">{t('Version')}</span><strong>{version}</strong>
    <button type="button" className="jini-btn jini-btn-secondary" onClick={() => void clipboard.copy(version)}>{t('Copy version')}</button>
    {clipboard.copied && <span role="status">{t('Version copied')}</span>}
  </div></section>;
}

/** Tovu's settings layout: a page header, one row of tabs, then the open tab's body. */
export function Settings({ interfaceSettings, activeTab, onSelectTab, version, t, execution, storage, Header }: {
  interfaceSettings: UserInterfaceSettingsPanelTab; activeTab: SettingsTab; onSelectTab: (id: string) => void;
  version: string; t: (key: string) => string; execution: ReactNode; storage: ReactNode;
  Header: ComponentType<{ kicker: string; title: string; description: string }>;
}) {
  const { locale, select } = useLanguage();
  const bodies: Record<SettingsTab, ReactNode> = {
    language: <LanguageTab locales={locales} selectedLocale={locale} onSelectLocale={select} />,
    interface: <section className="jini-settings-section">
      <div className="jini-settings-section-card">
        <span className="jini-field-label">{t('Theme')}</span>
        <p>{t('Themes, color mode, font and accent color live on the Appearance page.')}</p>
        <a className="text-link" href="/appearance">{t('Open Appearance')} <RemixIcon name="arrow-right-line" size={16} /></a>
      </div>
      <UserInterfaceSettingsPanel slice={interfaceSettings} locale={locale} useUserInterfaceTabHook={useInterfaceTab} agentHandle={agentHandle} />
    </section>,
    agents: execution,
    storage,
    about: <About version={version} t={t} />,
  };
  const active = tabs.find(item => item.id === activeTab) ?? tabs[0];
  return <section className="jini-page jenzi-settings">
    <Header kicker={t('Settings')} title={t('Jenzi settings')}
      description={t('Language, interface and the local AI agent for Jenzi on this computer.')} />
    <TabBar ariaLabel={t('Settings sections')} activeId={activeTab} onChange={onSelectTab}
      tabs={tabs.map(item => ({ id: item.id, label: t(item.label), icon: <RemixIcon name={item.icon} size={16} /> }))} />
    <div className="jenzi-settings-body" role="tabpanel" tabIndex={0} aria-label={t(active.label)}>{bodies[activeTab]}</div>
  </section>;
}
