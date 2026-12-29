import { useAdminKitValues } from '@jini-ai/admin/react/kit';
import { Observability as Screen, type ObservabilityProps } from '@jini-ai/admin/screens/observability/Observability';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/admin/screens/observability/observability.css';
import '@jini-ai/admin/screens/observability/recent-errors.css';
import { bindObservabilityHooks } from './hooks.ts';
import './observability.css';

export { MemoryChip } from './memory-chip.tsx';

const layoutClassNames = {
  page: 'jini-page', header: 'jini-page-header', headerText: 'jini-page-header-text',
  kicker: 'jini-page-kicker', title: 'jini-page-title observability-page-title', description: 'jini-page-description',
  // jini-settings-section: Jini styles its buttons only inside one, and the filter bar sits outside the tabs.
  section: 'jini-settings-section settings-ui-section settings-ui-section--page-flow observability-section',
};

export function bindObservability(host: Parameters<typeof bindObservabilityHooks>[0] & { readSpeed?: ObservabilityProps['readSpeed'] }) {
  const hooks = bindObservabilityHooks(host);
  return function Observability({ tabId }: { tabId?: string | null }) {
    return <FetchQueryProvider>
      <Screen {...hooks} readSpeed={host.readSpeed} tabId={tabId} productName="Jenzi" layoutClassNames={layoutClassNames}
        QueryCachePanel={() => null} useAdminKitValuesHook={useAdminKitValues} useAdminThemeBoundaryHook={() => ({})} />
    </FetchQueryProvider>;
  };
}
