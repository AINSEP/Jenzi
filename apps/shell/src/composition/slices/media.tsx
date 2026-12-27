import { Suspense } from 'react';
import { OverlayHost } from '@jini-ai/admin/react/overlays';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import '@jini-ai/admin/media/react/media.css';
import { useAppMedia } from './media.hooks';

export function AppMediaPage({ appId }: { appId: string }) {
  const scope = useAppMedia(appId);
  if (!scope) return <p role="status">Loading media…</p>;
  const { overlays, feature, admin, description } = scope;
  const { Page, tabs } = feature.react.pages.library;
  return <FetchQueryProvider><feature.react.Provider admin={admin}>
    <Suspense fallback={<p role="status">Loading media…</p>}>
      <Page tabs={tabs} description={description} />
    </Suspense>
    <OverlayHost controller={overlays} />
  </feature.react.Provider></FetchQueryProvider>;
}
