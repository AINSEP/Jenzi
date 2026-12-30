import type { ComponentProps } from 'react';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { useT } from '@jini-ai/ui';
import { AGENT_BEHAVIOR_SWITCHES } from '@jini-ai/core/settings';
import { Button, Notice, Switch } from '@jini-ai/ui-kit/react';
import { SettingsExecution, useExecutionSettings } from '@jenzi/ai-providers/react';
import { Settings } from '@jenzi/settings/react';
import { ShellToolConfirmation, useChatBehavior } from './chat';
import { invoke } from '../../shared/api';
import { useChatEditSettings, useExecutionSettingsRetry, useLocalAccessSettings } from './settings.hooks';
import { version } from '../../../package.json';
import { StorageRetentionSettings } from './storage-retention';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { pagePaths, settingsTab } from '../../shared/shell-pages';

export { dictionaries, initialLocale, localePersistence, translateShell, useInterfaceSettings } from '@jenzi/settings/react';

function LocalAccessSettings() {
  const t = useT();
  const { session, busy, readError, writeError, refresh, change, action } = useLocalAccessSettings();
  return <section className="jini-settings-section" aria-label={t('Local access')}>
    <div className="jini-settings-section-card jini-field-block">
      <span className="jini-field-label">{t('Local access')}</span>
      {readError && <LoadFailureNotice message={t(readError)} onRetry={refresh} size="inline"
        retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />}
      {writeError && <Notice>{t(writeError)}</Notice>}
      {!session && !readError && <p role="status">{t('Loading…')}</p>}
      {session && <>
        {session.mode === 'open' ? <p>{t('Open by default. Any process on this computer, including an AI agent, can call Jenzi without a token.')}</p>
          : <div data-agent-ignore="">
            <p>{t('Locked. The desktop app signs in automatically. A browser uses a session cookie. Trusted MCP clients need this bearer token. It changes each time Jenzi starts or you lock access again.')}</p>
            <label className="jini-field"><span className="jini-field-label">{t('MCP token')}</span>
              <input className="jini-input" readOnly autoComplete="off" spellCheck={false} value={session.mcpToken}
                onFocus={event => event.currentTarget.select()} />
            </label>
          </div>}
        <Button variant="secondary" disabled={busy} onPress={() => void change()}>
          {t(session.mode === 'open' ? 'Lock local access' : 'Unlock local access')}
        </Button>
      </>}
    </div>
    {action.confirmation && <ShellToolConfirmation key={action.confirmation.token} {...action.confirmation} onClose={action.close} />}
  </section>;
}

function ChatEditSettings() {
  const t = useT();
  const { enabled, busy, readError, writeError, refresh, change } = useChatEditSettings();
  return <section className="jini-settings-section" aria-label={t('Chat permissions')}>
    <div className="jini-settings-section-card jini-field-block">
      {enabled === undefined && !readError && <p role="status">{t('Loading…')}</p>}
      {enabled !== undefined && <Switch label={t('Jenzi-wide chat can edit apps')} checked={enabled}
        disabled={busy} onCheckedChange={({ checked }) => void change(checked)} />}
      <p>{t('When off, Jenzi-wide chat can give advice and open apps. App chats can still edit their own app.')}</p>
      {readError && <LoadFailureNotice message={t(readError)} onRetry={refresh} size="inline"
        retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />}
      {writeError && <Notice>{t(writeError)}</Notice>}
    </div>
  </section>;
}

const deleteSwitchLabel = AGENT_BEHAVIOR_SWITCHES.find(({ key }) => key === 'allowDeleteWithoutApproval')!.label;

function DeleteApprovalSetting() {
  const t = useT();
  const { on, busy, error, onChange } = useChatBehavior(invoke).allowDeleteWithoutApproval;
  return <section className="jini-settings-section" aria-label={t('Delete approval')}>
    <div className="jini-settings-section-card jini-field-block">
      <Switch label={t(deleteSwitchLabel)} checked={on} disabled={busy}
        onCheckedChange={({ checked }) => onChange({ on: checked })} />
      {error && <Notice>{t(error)}</Notice>}
    </div>
  </section>;
}

function ExecutionSettings({ retry }: { retry: () => void }) {
  const t = useT();
  const settings = useExecutionSettings();
  if (settings.loadError) return <LoadFailureNotice message={t('Could not load execution settings.')}
    detail={settings.loadError} onRetry={retry} retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />;
  return <>
    {!settings.value && <p role="status">{t('Loading…')}</p>}
    {settings.saveState.status === 'error' && <Notice>{t('Could not save execution settings.')}</Notice>}
    {settings.value && <SettingsExecution value={settings.value} onChange={settings.onChange} />}
  </>;
}

function LocalAgents() {
  const { attempt, retry } = useExecutionSettingsRetry();
  return <>
    <LocalAccessSettings />
    <ChatEditSettings />
    <DeleteApprovalSetting />
    <ExecutionSettings key={attempt} retry={retry} />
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
    version={version} t={t} execution={<LocalAgents />} storage={<StorageRetentionSettings />} Header={PageHeader} />;
}
