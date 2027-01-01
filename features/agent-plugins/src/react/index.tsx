import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { createPluginRules } from '@jini-ai/admin/screens/plugins/rules';
import { PluginRulesProvider } from '@jini-ai/admin/screens/plugins/rules-context';
import { AgentPluginRow as JiniAgentPluginRow } from '@jini-ai/admin/screens/plugins/AgentPluginRow';
import { PackageFilesModal } from '@jini-ai/admin/screens/plugins/PackageFilesModal';
import type { AgentPluginListRow } from '@jini-ai/admin/agent-plugins/models';
import { RemixIcon, useI18n, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, Switch, TextField } from '@jini-ai/ui-kit/react';
import type { AgentPluginRow } from '../types.ts';
import { agentPluginTabs, useAgentPluginsPanel, useAppAgentPlugins, type AgentPluginsPanelOptions, type AppAgentPluginsPort } from './hooks.ts';

export { createInvokeClient } from './client.ts';
export { createAgentPluginsController, useAgentPlugins, type AgentPluginsController, type AgentPluginsState } from './hooks.ts';

const rules = createPluginRules({ productName: 'Jenzi', translate: ({ key }) => key,
  describeApiError: ({ e, fallback }) => e instanceof Error ? e.message : fallback,
  isApiError: (e): e is Error & { code?: string } => e instanceof Error, isProviderSettingRequired: () => false });
const toListRow = (row: AgentPluginRow): AgentPluginListRow =>
  ({ ...row, skills: row.skills.map(({ name, summary }) => ({ name, summary: summary ?? '' })), hostOk: true });

export function AgentPluginsPanel(options: AgentPluginsPanelOptions) {
  const t = useT();
  const { locale } = useI18n();
  const view = useAgentPluginsPanel(options);
  const files = view.inspected?.files.map(relativePath => {
    const read = relativePath === view.selectedPath ? view.fileRead : undefined;
    // Jini words the reason when a file is binary, too large or unreadable.
    return read?.file ? rules.toPackageFileView({ file: read.file, translate: t })
      : { relativePath, content: null, unavailableReason: read?.error ?? t('Loading…') };
  }) ?? [];

  return <PluginRulesProvider rules={rules}>
    <TabBar ariaLabel={t('Agent plugin sections')} activeId={view.tab} onChange={view.selectTab}
      tabs={agentPluginTabs.map(({ id, label, icon }) => ({ id, handle: 'agent-plugins-tab-' + id, label: t(label), icon: <RemixIcon name={icon} size={16} /> }))} />
    <div className="jenzi-plugins-body" role="tabpanel" tabIndex={0} aria-label={t(agentPluginTabs.find(item => item.id === view.tab)?.label ?? 'Installed')}>
      {view.unread ? <LoadFailureNotice message={t('Could not load agent plugins.')} detail={view.error} onRetry={view.refresh}
        retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />
        : view.error && <p className="page-error" role="alert">{view.error}</p>}
      {view.tab === 'add' ? <form className="jini-settings-section-card jenzi-plugin-install" onSubmit={view.submit}>
        <TextField label={t('Plugin folder or ZIP path')} value={view.folder} onValueChange={({ value }) => view.setFolder(value)}
          placeholder="/path/to/agent-plugin" disabled={view.busyId !== null} />
        <div className="jenzi-plugin-install-actions">
          <Button type="submit" variant="primary" disabled={!view.folder.trim() || view.busyId !== null}>{t('Install from path')}</Button>
          <Button type="button" variant="secondary" disabled={view.busyId !== null} onPress={view.pickZip}>{t('Install from ZIP')}</Button>
          <input ref={view.fileInput} type="file" accept=".zip,application/zip" hidden aria-label={t('Plugin ZIP file')} data-testid="agent-plugin-zip"
            onChange={event => void view.addZip(event.target.files?.[0])} />
        </div>
      </form> : <>
        <p className="agent-plugins-lede">{t('Agent plugins package skills. Jenzi’s assistant can currently use only the reviewed guidance that ships with Jenzi.')}</p>
        {view.loading ? <p className="plugin-panel-status" role="status">{t('Loading…')}</p> : view.unread ? null : view.rows.length === 0 ? <p className="plugin-panel-status">{t(view.tab === 'downloaded' ? 'Nothing downloaded yet.' : 'No plugins installed yet.')}</p>
          : <ul className="agent-plugin-rows">{view.rows.map(row => <JiniAgentPluginRow key={`${row.pluginId}:${row.archiveDigest}`}
              plugin={toListRow(row)} t={t} locale={locale} expanded={view.expanded === row.pluginId} busy={view.busyId !== null}
              onToggleExpanded={() => view.toggleExpanded(row.pluginId)} onInspect={() => view.inspect(row)}
              stateControl={{ kind: 'toggle', onToggleEnabled: () => void view.setEnabled(row.pluginId, !row.enabled) }}
              agentHandleBase={`agent-plugin-${row.pluginId}`}
              update={row.skills.some(skill => skill.summary) && <ul className="jenzi-plugin-summaries">
                {row.skills.filter(skill => skill.summary).map(skill => <li key={skill.name}><strong>{skill.name}</strong> {skill.summary}</li>)}
              </ul>} />)}</ul>}
      </>}
    </div>
    {view.inspected && <PackageFilesModal title={`${t('Package files')} — ${view.inspected.displayName}`}
      files={files} selectedFile={files.find(file => file.relativePath === view.selectedPath) ?? null}
      onSelectFile={view.selectFile} onClose={() => view.inspect()} handlePrefix="agent-plugin-file" t={t}
      status={files.length ? null : { role: 'status', text: t('No package files.') }} />}
  </PluginRulesProvider>;
}

export function AppAgentPluginSwitches({ appId, port }: { appId: string; port: AppAgentPluginsPort }) {
  const t = useT();
  const { rows, pending, error, readError, refresh, toggle } = useAppAgentPlugins(appId, port);
  return <section className="dash-panel" aria-label={t('Agent plugins')}>
    <div className="dash-panel-head"><h2 className="dash-panel-title">{t('Agent plugins')}</h2></div>
    <div className="dash-panel-body">
      {error && <p className="page-error" role="alert">{error}</p>}
      {readError && <LoadFailureNotice message={t('Could not load app plugin permissions.')} detail={readError} size="inline"
        onRetry={refresh} retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />}
      {!rows && !readError && <p role="status">{t('Loading…')}</p>}
      {rows?.length === 0 && <p>{t('No plugins installed yet.')}</p>}
      {rows?.length ? <>
        <p className="agent-plugins-lede">{t('The assistant uses the plugins that are switched on here, in this app only.')}</p>
        <ul className="agent-plugin-rows">{rows.map(row => <li key={row.id} className="app-plugin-row">
          <Switch label={row.name} checked={row.enabledInApp !== false}
            disabled={pending} onCheckedChange={({ checked }) => void toggle(row.id, checked)} />
          {!row.enabled && <span className="app-plugin-row-note">{t('Off for all apps')}</span>}
        </li>)}</ul>
      </> : null}
    </div>
  </section>;
}
