// jini-first: glue — Mount the shared library with app-specific ports and a private query cache.
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useT } from '@jini-ai/ui';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import { createAdmin } from '@jini-ai/admin/core/module';
import { createHttpTransport } from '@jini-ai/admin/core';
import { reactModuleUi } from '@jini-ai/admin/core/react';
import { createOverlayController, OverlayHost } from '@jini-ai/admin/react/overlays';
import type { EmbedPolicyPort, MediaApiPort } from '@jini-ai/admin/media';
import { createHttpMediaApi } from '@jini-ai/admin/media/adapters/http';
import { media } from '@jini-ai/admin/media/react';
import '@jini-ai/admin/media/react/media.css';
import { appMediaPath } from '../../shared/paths';
import { PluginKit } from './plugin-kit';

const root = appMediaPath;
const transport = createHttpTransport({ baseUrl: root, fetch: ({ url }, init) => fetch(url, { ...init, mode: 'same-origin' }) });
const permissions = ['media.read', 'media.upload', 'media.update', 'media.delete.force'];
const embedPolicy: EmbedPolicyPort = {
  // Local library files have no published embed settings.
  allowedAttributeNames: [],
  isAllowedAttributeName: () => false,
  parseAttributes: ({ text }) => {
    const error = text.trim() ? { reason: 'disallowed-name' as const, attribute: text } : null;
    return { attributes: {}, error, errors: error ? [error] : [] };
  },
};

function mediaApi(appId: string): MediaApiPort {
  const { trash: _trash, ...library } = createHttpMediaApi({
    basePath: '/' + appId,
    transport: {
      request: ({ path, method, body }, { signal } = {}) =>
        transport.request({ path }, { method, signal, body: body === undefined ? undefined : JSON.stringify(body) }),
      url: ({ path }) => root + path,
    },
  }, { replacePath: ({ id }) => '/' + appId + '/' + encodeURIComponent(id) + '/replace' });
  return library; // The shared library uses direct, confirmed permanent deletion in this mode.
}

function mountMedia(appId: string) {
  const overlays = createOverlayController({});
  const module = media({ ui: reactModuleUi, overlays });
  const admin = createAdmin({ modules: [module], ports: { mediaApi: mediaApi(appId), embedPolicy } }, { permissions });
  return { overlays, admin, module };
}

export function AppMediaPage({ appId }: { appId: string }) {
  const t = useT();
  const [session, setSession] = useState<ReturnType<typeof mountMedia>>();
  const [tab, selectTab] = useState('all');
  useEffect(() => {
    const active = mountMedia(appId);
    setSession(active);
    return () => { active.overlays.dispose(); active.admin.dispose({}); };
  }, [appId]);
  const description = useMemo(() => session?.admin.describe({}).pages[0], [session]);
  if (!session || !description) return <p role="status">{t('Loading media…')}</p>;
  const { overlays, admin, module } = session;
  const { Page, tabs } = module.react.pages.library;
  return <PluginKit><FetchQueryProvider>
    <module.react.Provider admin={admin}>
      <Suspense fallback={<p role="status">{t('Loading media…')}</p>}>
        <Page tabs={tabs} description={description} requestedTab={tab} onTabChange={({ tab }) => selectTab(tab)} />
      </Suspense>
      <OverlayHost controller={overlays} />
    </module.react.Provider>
  </FetchQueryProvider></PluginKit>;
}
