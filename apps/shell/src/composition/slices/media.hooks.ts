// jini-first: glue — supplies the authorized Jenzi app route to Jini's media module.
import { createAdmin } from '@jini-ai/admin/core/module';
import { reactModuleUi, useController } from '@jini-ai/admin/core/react';
import { queryMedia, type MediaApiPort, type MediaAsset } from '@jini-ai/admin/media';
import { media } from '@jini-ai/admin/media/react';
import { createOverlayController } from '@jini-ai/admin/react/overlays';
import { EMBED_HTML_ATTRIBUTE_ALLOWED_NAMES, isAllowedEmbedHtmlAttributeName, parseEmbedHtmlAttributes } from '@jini-ai/cms/widgets/markers';
import { toolResponseError } from '../../shared/api';

function appMediaApi(appId: string): MediaApiPort {
  const url = '/api/app-media/' + encodeURIComponent(appId);
  async function request<T>(signal?: AbortSignal, body?: object): Promise<T> {
    const response = await fetch(url, { signal, cache: 'no-store', ...(body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }) });
    const result = await response.json();
    if (!response.ok) throw toolResponseError(result, response.status, 'Could not open app Media.');
    return result as T;
  }
  return {
    async list(query, options) {
      return queryMedia({ media: await request<MediaAsset[]>(options?.signal), query });
    },
    upload: (upload, options) => {
      const { signal, ...patch } = options ?? {};
      return request(signal, { operation: 'upload', upload, patch });
    },
    update: ({ id, patch }, options) => request(options?.signal, { operation: 'update', id, patch }),
    replace: ({ id, upload }, options) => request(options?.signal, { operation: 'replace', id, upload }),
    delete: ({ id }, options) => request(options?.signal, { operation: 'delete', id }),
    originalUrl: ({ id, version }) => url + '?' + new URLSearchParams({ file: id, ...(version !== undefined && { v: String(version) }) }),
  };
}

function createAppMedia(appId: string) {
  const overlays = createOverlayController({});
  const feature = media({ overlays, ui: reactModuleUi });
  const admin = createAdmin({ modules: [feature], ports: {
    mediaApi: appMediaApi(appId),
    embedPolicy: { allowedAttributeNames: EMBED_HTML_ATTRIBUTE_ALLOWED_NAMES,
      isAllowedAttributeName: isAllowedEmbedHtmlAttributeName, parseAttributes: parseEmbedHtmlAttributes },
  } }, { permissions: ['media.read', 'media.upload', 'media.update', 'media.delete.force'] });
  return { overlays, feature, admin, description: admin.describe().pages[0]!,
    // Nothing to publish: these two let Jini's useController own the lifetime.
    subscribe: () => () => {}, getSnapshot: () => null,
    dispose: () => { admin.dispose(); overlays.dispose(); },
  };
}

/** Null until the first commit. A disposed admin cannot be read again, so each effect run builds its own. */
export function useAppMedia(appId: string) {
  return useController({ create: () => createAppMedia(appId), dependencies: [appId] }).controller;
}
