import { createPluginRules } from '@jini-ai/admin/screens/plugins/rules';
import { PluginRulesProvider } from '@jini-ai/admin/screens/plugins/rules-context';
import { AgentPluginRow as JiniAgentPluginRow } from '@jini-ai/admin/screens/plugins/AgentPluginRow';
import type { AgentPluginListRow } from '@jini-ai/admin/agent-plugins/models';
import { RemixIcon, useI18n, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, ConfirmDialog, Dialog, TextField } from '@jini-ai/ui-kit/react';
import type { AgentPluginRow, AgentPluginsClient } from '../types.ts';
import { agentPluginTabs, useAgentPluginsPanel } from './hooks.ts';

export { createInvokeClient } from './client.ts';
export { createAgentPluginsController, useAgentPlugins, type AgentPluginsController, type AgentPluginsState } from './hooks.ts';

const rules = createPluginRules({ productName: 'Jenzi', translate: ({ key }) => key,
  describeApiError: ({ e, fallback }) => e instanceof Error ? e.message : fallback,
  isApiError: (e): e is Error & { code?: string } => e instanceof Error, isProviderSettingRequired: () => false });
const uninstallNoteId = 'jenzi-agent-plugins-uninstall-note';
const toListRow = (row: AgentPluginRow): AgentPluginListRow =>
  ({ ...row, skills: row.skills.map(({ name, summary }) => ({ name, summary: summary ?? '' })), hostOk: true });

export function AgentPluginsPanel({ client, onRefresh }: { client: AgentPluginsClient; onRefresh?: (listener: () => void) => () => void }) {
  const t = useT();
  const { locale } = useI18n();
  const view = useAgentPluginsPanel(client, onRefresh);

  return <PluginRulesProvider rules={rules}>
    <TabBar ariaLabel={t('Agent plugin sections')} activeId={view.tab} onChange={view.selectTab}
      tabs={agentPluginTabs.map(({ id, label, icon }) => ({ id, label: t(label), icon: <RemixIcon name={icon} size={16} />,
        ...(id === 'marketplace' ? { tag: t('Soon'), disabled: true } : {}) }))} />
    <div className="jenzi-plugins-body" role="tabpanel" aria-label={t(agentPluginTabs.find(item => item.id === view.tab)?.label ?? 'Installed')}>
      {view.error && <p className="page-error" role="alert">{view.error}</p>}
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
        {view.loading ? <p className="plugin-panel-status" role="status">{t('Loading…')}</p> : view.rows.length === 0 ? <p className="plugin-panel-status">{t('No plugins installed yet.')}</p>
          : <ul className="agent-plugin-rows">{view.rows.map(row => <JiniAgentPluginRow key={`${row.pluginId}:${row.archiveDigest}`}
              plugin={toListRow(row)} t={t} locale={locale} expanded={view.expanded === row.pluginId} busy={view.busyId !== null}
              onToggleExpanded={() => view.toggleExpanded(row.pluginId)} onInspect={() => view.setInspected(row)}
              stateControl={{ kind: 'toggle', onToggleEnabled: () => void view.setEnabled(row.pluginId, !row.enabled) }}
              uninstallNoteId={uninstallNoteId} agentHandleBase={`agent-plugin-${row.pluginId}`}
              update={row.skills.some(skill => skill.summary) && <ul className="jenzi-plugin-summaries">
                {row.skills.filter(skill => skill.summary).map(skill => <li key={skill.name}><strong>{skill.name}</strong> {skill.summary}</li>)}
              </ul>} />)}</ul>}
        <div className="agent-plugins-footnotes">
          <p id={uninstallNoteId} className="plugin-panel-status">{t('Bundled plugins cannot be uninstalled. To remove a plugin you added, disable it and open its package files.')}</p>
        </div>
      </>}
    </div>
    {view.inspected && <Dialog open title={`${t('Package files')} — ${view.inspected.displayName}`} onClose={() => view.setInspected(undefined)}>
      <ul className="jenzi-plugin-summaries">{view.inspected.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
      {/* Jini 0.7.8 reserves the row's trash slot, with no uninstall callback. */}
      {view.inspected.origin === 'operator-installed' && <Button variant="secondary" disabled={view.inspected.enabled || view.busyId !== null}
        attrs={{ 'aria-describedby': uninstallNoteId }} onPress={() => {
          view.requestRemove(view.inspected);
          view.setInspected(undefined);
        }}>{t('Uninstall')}</Button>}
    </Dialog>}
    <ConfirmDialog open={view.removal !== undefined} title={`${t('Remove Agent plugin')} ${view.removal?.displayName ?? ''}?`}
      consequence={t('The installed files will be deleted. You can install it again from its original folder or ZIP.')}
      confirmLabel={t('Remove')} cancelLabel={t('Cancel')} tone="danger" onConfirm={view.confirmRemove} onCancel={view.cancelRemove} />
  </PluginRulesProvider>;
}
