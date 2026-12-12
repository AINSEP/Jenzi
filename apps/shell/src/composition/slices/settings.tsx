import { useEffect, useState, type ComponentProps } from 'react';
import { useT } from '@jini-ai/ui';
import { Button, Notice } from '@jini-ai/ui-kit/react';
import { SettingsExecution, useExecutionSettings } from '@jenzi/ai-providers/react';
import { Settings } from '@jenzi/settings/react';
import { subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { invoke } from '../../shared/api';
import type { LocalAccessSession } from '../../shared/contracts';
import { ShellToolConfirmation } from './chat';
import { useConfirmedAction } from './confirmation.hooks';
import { version } from '../../../package.json';
import { PageHeader } from '../../shared/PageHeader';
import { pagePaths, settingsTab } from '../../shared/shell-pages';

export { dictionaries, initialLocale, localePersistence, translateShell, useInterfaceSettings } from '@jenzi/settings/react';

function LocalAccessSettings() {
  const t = useT();
  const action = useConfirmedAction('local-access');
  const [session, setSession] = useState<LocalAccessSession>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current: AbortController;
    function refresh() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      void invoke('settings.local_access.session', {}, signal).then(value => {
        if (!signal.aborted) { setSession(value); setError(undefined); }
      }).catch(() => {
        if (!signal.aborted) setError('Open the window launched by Jenzi to manage local access.');
      });
    }
    refresh();
    const unsubscribe = subscribeToSettingsRefresh(scope => {
      if (!scope || scope.includes('local-access')) refresh();
    });
    return () => { current.abort(); unsubscribe(); };
  }, []);
  async function change() {
    if (!session || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setSession(session.mode === 'open' ? await invoke('settings.local_access.set', { mode: 'locked' })
        : await action.run<{ mode: 'open' }>('settings.local_access.set', { mode: 'open' }, {
          open: 'Could not request approval.', incomplete: 'Check Local access before trying again.',
        }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change local access.');
    } finally { setBusy(false); }
  }
  return <section className="jini-settings-section" aria-label={t('Local access')}>
    <div className="jini-settings-section-card jini-field-block">
      <span className="jini-field-label">{t('Local access')}</span>
      {error && <Notice>{t(error)}</Notice>}
      {session && <>
        {session.mode === 'open' ? <p>{t('Open by default. Any process on this computer, including an AI agent, can call Jenzi without a token.')}</p>
          : <div data-agent-ignore="">
            <p>{t('Locked. The shell signs in automatically. Trusted MCP clients need this bearer token. It changes each time Jenzi starts.')}</p>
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

function LocalAgents() {
  const t = useT();
  const settings = useExecutionSettings();
  return <>
    <LocalAccessSettings />
    {settings.loadError && <Notice>{settings.loadError}</Notice>}
    {settings.saveState.status === 'error' && <Notice>{t('Could not save execution settings.')}</Notice>}
    {settings.value && <SettingsExecution value={settings.value} onChange={settings.onChange} />}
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
