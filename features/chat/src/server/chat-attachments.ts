import type { ServerRoute } from '@jini-ai/core/contracts/server';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareMessageAttachments } from '@jini-ai/daemon';
import { attachmentCleanupRoutes, attachmentUploadRoutes, createDiskAttachmentStore, type DaemonRouteHost } from '@jini-ai/daemon/http';
import { attachmentHint, attachmentImageType, attachmentText, maxAttachmentBytes, maxBatchBytes, maxFiles } from '../attachment-policy.ts';

/** Prepare the shell routes and turn claims against one lazily opened store. */
export function createChatAttachments<Transport>(dataDir: string, invalidInput: (message: string) => Error,
  mountRoutes: (routesFor: (host: DaemonRouteHost) => ServerRoute[]) => Transport) {
  let mounted: ReturnType<typeof mount> | undefined;
  async function mount() {
    const store = await createDiskAttachmentStore({ uploadDirectory: join(dataDir, 'uploads') }, {
      maxAttachments: maxFiles, maxBatchBytes,
    });
    const deps = { store, maxAttachmentBytes };
    const transport = mountRoutes(host => [...attachmentUploadRoutes({ deps, host }), ...attachmentCleanupRoutes({ deps, host })]);
    return { store, transport };
  }
  const ready = () => mounted ??= mount().catch((error: unknown) => { mounted = undefined; throw error; });

  return {
    transport: async () => (await ready()).transport,
    async claim(value: unknown, runId: string, signal: AbortSignal) {
      if (value === undefined || Array.isArray(value) && !value.length) return undefined;
      if (!Array.isArray(value) || value.length > maxFiles ||
        value.some((ref) => typeof ref !== 'string' || !/^attachment:[a-f0-9-]{36}$/.test(ref))) {
        throw invalidInput('Choose up to six files through the composer.');
      }
      const { store } = await ready();
      const claim = await store.claim({ runId, attachments: value.map((path: string) => ({ path, name: '', kind: 'file' })) });
      const images = new Map<string, { name: string; path: string; bytes: Uint8Array; mimeType: string }>();
      const textFiles: string[] = [];
      for (const { path, name } of claim.attachments) {
        const bytes = await readFile(path, { signal });
        const mimeType = attachmentImageType(bytes);
        if (mimeType) {
          images.set(path, { name, path, bytes, mimeType });
          continue;
        }
        const content = attachmentText(bytes);
        if (content === undefined) throw invalidInput(`${name}: ${attachmentHint}`);
        textFiles.push(JSON.stringify({ name, content }));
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
