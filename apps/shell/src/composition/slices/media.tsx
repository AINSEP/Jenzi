import { Suspense } from 'react';
import { OverlayHost } from '@jini-ai/admin/react/overlays';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import '@jini-ai/admin/media/react/media.css';
import { useAppMedia } from './media.hooks';
import { PluginKit } from './plugin-kit';

export function AppMediaPage({ appId }: { appId: string }) {
  const { overlays, feature, admin, description } = useAppMedia(appId);
  const { Page, tabs } = feature.react.pages.library;
  return <PluginKit><FetchQueryProvider><feature.react.Provider admin={admin}>
    <Suspense fallback={<p role="status">Loading media…</p>}>
      <Page tabs={tabs} description={description} />
    </Suspense>
    <OverlayHost controller={overlays} />
  </feature.react.Provider></FetchQueryProvider></PluginKit>;
}
