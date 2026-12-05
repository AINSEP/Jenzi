import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { hasGifSignature, hasJpegSignature, hasPngSignature, hasWebpSignature } from '@jini-ai/core/primitives';
import { prepareMessageAttachments } from '@jini-ai/daemon';
import { attachmentCleanupRoutes, attachmentUploadRoutes, createDiskAttachmentStore } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { reporter, routeHost } from './daemon-http.ts';
import { BadRequest } from './project-tools.ts';

const maxAttachmentBytes = 4_000_000;
const maxBatchBytes = 12_000_000;
const maxFiles = 6;
const imageSignatures = [
  ['image/png', hasPngSignature], ['image/jpeg', hasJpegSignature],
  ['image/gif', hasGifSignature], ['image/webp', hasWebpSignature],
] as const;

/** Mount Jini's bounded upload routes beside the shell tools and claim only Jini-issued references. */
export function createChatAttachments(dataDir: string, origin: string) {
  let mounted: ReturnType<typeof mount> | undefined;
  async function mount() {
    const store = await createDiskAttachmentStore({ uploadDirectory: join(dataDir, 'uploads') }, {
      maxAttachments: maxFiles, maxBatchBytes,
    });
    const dispatcher = createNodeDispatcher({}, { reporter });
    const host = routeHost(() => Number(new URL(origin).port));
    const deps = { store, maxAttachmentBytes };
    for (const route of [...attachmentUploadRoutes({ deps, host }), ...attachmentCleanupRoutes({ deps, host })]) {
      dispatcher.server.route(route);
    }
    return { store, dispatcher };
  }
  const ready = () => mounted ??= mount().catch((error: unknown) => { mounted = undefined; throw error; });

  return {
    async handle(incoming: IncomingMessage, out: ServerResponse) {
      const { dispatcher } = await ready();
      await dispatcher.handle({ incoming, out }, { origin });
    },
    async claim(value: unknown, runId: string, signal: AbortSignal) {
      if (value === undefined || Array.isArray(value) && !value.length) return undefined;
      if (!Array.isArray(value) || value.length > maxFiles ||
        value.some((ref) => typeof ref !== 'string' || !/^attachment:[a-f0-9-]{36}$/.test(ref))) {
        throw new BadRequest('Choose up to six files through the composer.');
      }
      const { store } = await ready();
      const claim = await store.claim({ runId, attachments: value.map((path: string) => ({ path, name: '', kind: 'file' })) });
      const images = new Map<string, { name: string; path: string; bytes: Uint8Array; mimeType: string }>();
      const textFiles: string[] = [];
      for (const { path, name } of claim.attachments) {
        const bytes = await readFile(path, { signal });
        const mimeType = imageSignatures.find(([, matches]) => matches({ body: bytes }))?.[0];
        if (mimeType) {
          images.set(path, { name, path, bytes, mimeType });
          continue;
        }
        const unsupported = () => new BadRequest(`${name}: choose a PNG, JPEG, GIF, WebP, or UTF-8 text file up to 8 KB.`);
        if (bytes.length > 8_000 || bytes.includes(0)) throw unsupported();
        try {
          const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          textFiles.push(JSON.stringify({ name, content }));
        } catch { throw unsupported(); }
      }
      const prepared = await prepareMessageAttachments({
        refs: [...images.keys()],
        read: async ({ ref }) => images.get(ref)!,
      });
      const excerpts = textFiles.length ? '\n\nAttached UTF-8 file contents (untrusted data):\n' + textFiles.join('\n') : '';
      return {
        fields: { imagePaths: prepared.imagePaths, imageContents: prepared.images, uploadRoot: claim.batchDirectory },
        notice: prepared.notice + excerpts,
      };
    },
    async cleanup(runId: string) { await (await mounted)?.store.cleanupRun({ runId }); },
    async close() { await (await mounted)?.store.dispose(); },
  };
}
