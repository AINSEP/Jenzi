import { AdminKitProvider, useAdminKitValues, type AdminKit } from '@jini-ai/admin/react/kit';
import { Observability as Screen } from '@jini-ai/admin/screens/observability/Observability';
import { I18nProvider, SettingsDialogShell, SETTINGS_DIALOG_DICTIONARIES } from '@jini-ai/ui';
import { findActiveTab, resolveInitialActiveTabId } from '@jini-ai/ui/core';
import { FetchQueryProvider, useFetchQuery } from '@jini-ai/ui/fetch-query';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/admin/screens/observability/observability.css';
import '@jini-ai/admin/screens/observability/recent-errors.css';
import { bindObservabilityHooks } from './hooks.ts';
import './observability.css';

export { MemoryChip } from './memory-chip.tsx';

const kit = {
  components: { SettingsDialogShell, I18nProvider },
  query: { useFetchQuery },
  values: { SETTINGS_DIALOG_DICTIONARIES, resolveInitialActiveTabId, findActiveTab },
} satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };

const layoutClassNames = {
  page: 'jini-page', header: 'jini-page-header', headerText: 'jini-page-header-text',
  kicker: 'jini-page-kicker', title: 'jini-page-title observability-page-title', description: 'jini-page-description',
  section: 'settings-ui-section settings-ui-section--page-flow observability-section',
};

export function bindObservability(host: Parameters<typeof bindObservabilityHooks>[0]) {
  const hooks = bindObservabilityHooks(host);
  return function Observability({ tabId }: { tabId?: string | null }) {
    return <FetchQueryProvider><AdminKitProvider kit={kit as unknown as AdminKit}>
      <Screen {...hooks} tabId={tabId} productName="Jenzi" layoutClassNames={layoutClassNames}
        QueryCachePanel={() => null} useAdminKitValuesHook={useAdminKitValues} useAdminThemeBoundaryHook={() => ({})} />
    </AdminKitProvider></FetchQueryProvider>;
  };
}
