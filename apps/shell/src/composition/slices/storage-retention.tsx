// jini-first: glue — Bind the host's local retention policy to Settings.
import { useT } from '@jini-ai/ui';
import { useSettingsSlice } from '@jini-ai/ui/panel-kit';
import { Button, Notice, Switch } from '@jini-ai/ui-kit/react';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import type { StorageRetention } from '../../shared/contracts';
import { invoke } from '../../shared/api';

export function StorageRetentionSettings() {
  const t = useT();
  const settings = useSettingsSlice<StorageRetention | null>({
    defaultValue: null,
    load: () => invoke('settings.storage_retention.get', {}),
    async save({ next }) {
      if (!next) return [];
      await invoke('settings.storage_retention.set', next);
      return ['storage-retention'];
    },
    namespaces: ['storage-retention'],
    refreshPort: {
      publish: ({ namespaces }) => publishSettingsRefresh(namespaces),
      subscribe: ({ listener }) => subscribeToSettingsRefresh(listener),
    },
  });
  const saved = settings.value;
  const busy = settings.saveState.status === 'saving';
  const error = settings.loadError ?? (settings.saveState.status === 'error' ? settings.saveState.message : null);
  return <section className="jini-settings-section" aria-label={t('Automatic cleanup')}>
    <div className="jini-settings-section-card jini-field-block">
      {saved && <>
        <Switch label={t('Automatically clear old diagnostic and cache data')} checked={saved.enabled}
          disabled={busy} onCheckedChange={({ checked }) => settings.onChange({ ...saved, enabled: checked })} />
        <form key={saved.days} onSubmit={event => {
          event.preventDefault();
          const days = Number(new FormData(event.currentTarget).get('days'));
          if (days !== saved.days) settings.onChange({ ...saved, days });
        }}>
          <label className="jini-field">
            <span className="jini-field-label">{t('Keep data for this many days')}</span>
            <input className="jini-input" name="days" type="number" min={1} max={3650} step={1}
              defaultValue={saved.days} disabled={busy} required />
          </label>
          <Button type="submit" variant="secondary" disabled={busy}>{t('Save')}</Button>
        </form>
      </>}
      <p>{t('Daily cleanup covers old incident logs, local traces, temporary diagnostic files, preview caches and crash dumps.')}</p>
      {error && <Notice>{t(error)}</Notice>}
    </div>
  </section>;
}
