import { agentHandle } from '@jini-ai/core/agent-handles';
import { UserInterfaceSettingsPanel, type UserInterfaceSettingsPanelTab } from '@jini-ai/admin/screens/settings/UserInterfaceSettingsPanel';
import { AgentIcon, LanguageTab, RemixIcon, SettingsDialogShell, useT } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import '@jini-ai/admin/screens/settings/user-interface-settings.css';
import { PageHeader } from '../../shared/PageHeader';
import { version } from '../../../package.json';
import { locales, useLanguage, useLocalAgents } from './hooks';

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

export function Settings({ interfaceSettings }: { interfaceSettings: UserInterfaceSettingsPanelTab }) {
  const t = useT();
  const { locale, select } = useLanguage();
  return <section className="jini-page">
    <PageHeader title={t('Settings')} />
    <SettingsDialogShell initialActiveTabId="language" fullscreenEnabled={false} tabs={[
      { id: 'language', label: t('Language'), title: t('Language'), icon: <RemixIcon name="translate-2" size={16} />,
        panel: <LanguageTab locales={locales} selectedLocale={locale} onSelectLocale={select} /> },
      { id: 'interface', label: t('User interface'), title: t('User interface'), icon: <RemixIcon name="palette-line" size={16} />,
        panel: <section className="jini-settings-section">
          <div className="jini-settings-section-card">
            <span className="jini-field-label">{t('Theme')}</span>
            <p>{t('Design system, color mode, font and accent colour live on the Appearance page.')}</p>
            <a className="text-link" href="/appearance">{t('Open Appearance')} <RemixIcon name="arrow-right-line" size={16} /></a>
          </div>
          <UserInterfaceSettingsPanel slice={interfaceSettings} locale={locale} useUserInterfaceTabHook={useInterfaceTab} agentHandle={agentHandle} />
        </section> },
      { id: 'agents', label: t('AI agent'), title: t('AI agent'), icon: <RemixIcon name="robot-2-line" size={16} />, panel: <LocalAgents /> },
      { id: 'about', label: t('About'), title: t('About'), icon: <RemixIcon name="information-line" size={16} />, panel:
        <section className="jini-settings-section"><div className="jini-settings-section-card">
          <span className="jini-field-label">{t('Version')}</span><strong>{version}</strong>
        </div></section> },
    ]} />
  </section>;
}
