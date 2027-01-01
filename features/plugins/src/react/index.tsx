import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { PluginRow } from '@jini-ai/admin/screens/plugins/PluginRow';
import { AgentPluginSurfaceFrame } from '@jini-ai/admin/screens/plugins/AgentPluginSurfaceFrame';
import { createPluginRules } from '@jini-ai/admin/screens/plugins/rules';
import { PluginRulesProvider } from '@jini-ai/admin/screens/plugins/rules-context';
import type { AdminPluginDto } from '@jini-ai/core/contracts/site/cms-plugins';
import { RemixIcon, useI18n, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, ConfirmDialog, IconButton, TextField } from '@jini-ai/ui-kit/react';
import { pluginTabs, usePluginsPanel, useJenziSurfaceFrame, type PluginsPanelOptions } from './hooks.ts';

export { createPluginsController, usePlugins, type PluginsClient, type PluginsController, type PluginListItem, type PluginsState, type PluginsPanelOptions } from './hooks.ts';

const rules = createPluginRules({ productName: 'Jenzi', translate: ({ key }) => key,
  describeApiError: ({ e, fallback }) => e instanceof Error ? e.message : fallback,
  isApiError: (e): e is Error & { code?: string } => e instanceof Error, isProviderSettingRequired: () => false });
const useLocale = () => useI18n().locale;

export function PluginsPage(options: PluginsPanelOptions) {
  const t = useT();
  const view = usePluginsPanel(options);
  return <PluginRulesProvider rules={rules}>
    <TabBar ariaLabel={t('Plugin sections')} activeId={view.tab} onChange={view.selectTab}
      tabs={pluginTabs.map(({ id, label, icon }) => ({ id, handle: 'plugins-tab-' + id, label: t(label), icon: <RemixIcon name={icon} size={16} /> }))} />
    <div className="jenzi-plugins-body" role="tabpanel" tabIndex={0} aria-label={t(pluginTabs.find(item => item.id === view.tab)?.label ?? 'Installed')}>
      {view.status === 'error' && !view.plugins.length
        ? <LoadFailureNotice message={t('Could not load plugins.')} detail={view.error ?? undefined} onRetry={view.refresh}
            retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />
        : view.error && <p className="page-error" role="alert">{view.error}</p>}
      {view.tab === 'add' ? <form className="jini-settings-section-card jenzi-plugin-install" onSubmit={view.submit}>
        <TextField label={t('Plugin folder')} value={view.folder} onValueChange={({ value }) => view.setFolder(value)}
          placeholder="/path/to/plugin-folder" disabled={view.busyId !== null} />
        <div className="jenzi-plugin-install-actions">
          <Button type="submit" variant="primary" disabled={!view.folder.trim() || view.reading || view.busyId !== null}>{t('Install from folder')}</Button>
          {view.canUpload && <>
            <input hidden type="file" ref={view.folderPicker} aria-label={t('Upload plugin folder')}
              onChange={event => void view.reviewFolder(event.currentTarget)} />
            <Button type="button" variant="secondary" disabled={view.reading || view.busyId !== null} onPress={view.pickFolder}>
              {t('Upload folder')}
            </Button>
          </>}
        </div>
      </form> : <>
        {view.status === 'loading' && <p className="plugin-panel-status" role="status">{t('Loading…')}</p>}
        {view.status === 'ready' && view.plugins.length === 0 && <p className="plugin-panel-status">{t(view.tab === 'downloaded' ? 'Nothing downloaded yet.' : 'No plugins installed yet.')}</p>}
        {view.plugins.length > 0 && <ul className="plugin-rows">{view.plugins.map(plugin => {
          const dto: AdminPluginDto = { id: plugin.id, name: plugin.name, version: plugin.version, source: 'site',
            tier: 'tier-3', status: 'valid', enabled: plugin.enabled, quarantine: null, errors: [], conflicts: [] };
          return <PluginRow key={plugin.id} plugin={dto} t={t} useAdminLocaleHook={useLocale} agentHandleBase={`plugin-${plugin.id}`}
            expanded={view.expanded === plugin.id} focused={view.tab === 'installed' && view.focusedId === plugin.id}
            onToggleExpanded={() => view.toggleExpanded(plugin.id)} onInspect={() => view.inspect(plugin.id)}
            action={view.tab === 'downloaded'
              ? <IconButton label={`${t('Remove')} ${plugin.name}`} variant="ghost" disabled={view.busyId !== null}
                  className="jenzi-plugin-remove" onPress={() => view.requestRemove(plugin)}><RemixIcon name="delete-bin-line" size={16} /></IconButton>
              : <Button variant="primary" disabled={view.busyId !== null} onPress={() => { void view.toggle(plugin.id); }}>
                  {plugin.enabled ? t('Disable') : t('Enable')}
                </Button>} />;
        })}</ul>}
        {view.inspected && <section className="jini-settings-section-card jenzi-plugin-inspect" aria-label={view.inspected.name}>
          <div className="jenzi-plugin-inspect-heading">
            <h2>{view.inspected.name}</h2>
            <Button variant="secondary" onPress={view.closeInspect}>{t('Close')}</Button>
          </div>
          {view.inspected.description && <p>{view.inspected.description}</p>}
          {!view.inspected.enabled && <p className="field-hint">{t('Enable this plugin to open its view.')}</p>}
          {view.surfaceError && <p className="page-error" role="alert">{view.surfaceError}</p>}
          {view.surface && <>
            {view.views.length > 1 && <TabBar ariaLabel={t('Plugin views')} activeId={view.surface.id}
              onChange={view.selectSurface} tabs={view.views.map(({ id, title }) => ({ id, label: title }))} />}
            <AgentPluginSurfaceFrame key={`${view.inspected.id}:${view.surface.id}`} pluginId={view.inspected.id}
              surface={view.surface} t={t} port={options.surfaces} useAdminSurfaceFrame={useJenziSurfaceFrame} />
          </>}
        </section>}
      </>}
    </div>
    <ConfirmDialog open={!!view.pending} title={`${t('Install')} ${view.pending?.name ?? ''} ${view.pending?.version ?? ''}?`}
      consequence={t('Only the manifest and these files will be uploaded. The plugin will start disabled.') + ' ' +
        Object.keys(view.pending?.upload.files ?? {}).join(', ')}
      confirmLabel={t('Install')} cancelLabel={t('Cancel')} agentMayConfirm={false}
      onConfirm={view.confirmUpload} onCancel={view.cancelUpload} />
    <ConfirmDialog open={view.removal !== null} title={`${t('Remove plugin')} ${view.removal?.name ?? ''}?`}
      consequence={t('The installed files will be deleted. You can install the plugin again from its original folder.')}
      confirmLabel={t('Remove')} cancelLabel={t('Cancel')} tone="danger" onConfirm={view.confirmRemove} onCancel={view.cancelRemove} />
  </PluginRulesProvider>;
}
