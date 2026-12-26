import type { ServerRoute } from '@jini-ai/core/contracts/server';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { detectUnicodeEncoding } from '@jini-ai/core/text';
import { prepareMessageAttachments } from '@jini-ai/daemon';
import { attachmentCleanupRoutes, attachmentUploadRoutes, createDiskAttachmentStore, type DaemonRouteHost } from '@jini-ai/daemon/http';
import { attachmentHint, attachmentKind, maxInlineTextBytes, type AttachmentKind } from '../attachment-policy.ts';

type PdfReader = (bytes: Uint8Array, maxCharacters: number, signal: AbortSignal) =>
  Promise<{ text: string; truncated: boolean }>;

async function excerpt(bytes: Uint8Array, label: Extract<AttachmentKind, { kind: 'file' }>['label'], limit: number, signal: AbortSignal, pdf: PdfReader,
  reporter?: Pick<ErrorReporter, 'record'>) {
  if (label === 'PDF') {
    try {
      const result = await pdf(bytes, limit, signal);
      if (result.text.trim()) return result;
      return { text: '', truncated: result.truncated, notice: 'No embedded text found. This may be a scanned PDF.' };
    } catch (error) {
      signal.throwIfAborted();
      reporter?.record({ error: new Error('PDF text extraction failed.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } }), step: 'Read an attached PDF', operation: 'jenzi.chat' });
      return { text: '', truncated: false, notice: 'Cannot extract PDF text. Request a readable or unlocked copy.' };
    }
  }
  const content = new TextDecoder(detectUnicodeEncoding({ bytes })).decode(bytes);
  // Never split a UTF-16 surrogate pair at the excerpt boundary.
  const end = /[\uD800-\uDBFF]/.test(content.charAt(limit - 1)) ? limit - 1 : limit;
  return { text: content.slice(0, end), truncated: content.length > end };
}

/** Prepare the shell routes and turn claims against one lazily opened store. */
export function createChatAttachments<Transport>(dataDir: string, invalidInput: (message: string) => Error,
  mountRoutes: (routesFor: (host: DaemonRouteHost) => ServerRoute[]) => Transport, pdf: PdfReader,
  reporter?: Pick<ErrorReporter, 'record'>) {
  let mounted: ReturnType<typeof mount> | undefined;
  async function mount() {
    // The owner's own uploads: every Jini default for file count and size is lifted.
    const unlimited = Number.MAX_SAFE_INTEGER;
    const store = await createDiskAttachmentStore({ uploadDirectory: join(dataDir, 'uploads') }, {
      maxAttachments: unlimited, maxBatchBytes: unlimited, maxStoredAttachments: unlimited, maxStoredBytes: unlimited,
    });
    const deps = { store, maxAttachmentBytes: unlimited, maxCleanupPaths: unlimited };
    const transport = mountRoutes(host => [...attachmentUploadRoutes({ deps, host }), ...attachmentCleanupRoutes({ deps, host })]);
    return { store, transport };
  }
  const ready = () => mounted ??= mount().catch((error: unknown) => { mounted = undefined; throw error; });

  return {
    transport: async () => (await ready()).transport,
    async claim(value: unknown, runId: string, signal: AbortSignal) {
      if (value === undefined || Array.isArray(value) && !value.length) return undefined;
      if (!Array.isArray(value) ||
        value.some((ref) => typeof ref !== 'string' || !/^attachment:[a-f0-9-]{36}$/.test(ref))) {
        throw invalidInput('Choose files through the composer.');
      }
      const { store } = await ready();
      const claim = await store.claim({ runId, attachments: value.map((path: string) => ({ path, name: '', kind: 'file' })) });
      const images = new Map<string, { name: string; path: string; bytes: Uint8Array; mimeType: string }>();
      const textFiles: string[] = [];
      // Reserve the original small-text allowance for every remaining file.
      let remaining = maxInlineTextBytes * claim.attachments.length;
      for (const [index, { path, name }] of claim.attachments.entries()) {
        signal.throwIfAborted();
        const bytes = await readFile(path, { signal });
        const kind = attachmentKind(bytes);
        if (!kind) throw invalidInput(`${name}: ${attachmentHint}`);
        if (kind.kind === 'image') images.set(path, { name, path, bytes, mimeType: kind.mimeType });
        else if (kind.kind === 'text') {
          remaining -= kind.content.length;
          textFiles.push(JSON.stringify({ name, content: kind.content }));
        } else {
          const reserve = (claim.attachments.length - index - 1) * maxInlineTextBytes;
          const limit = Math.min(96_000, remaining - reserve);
          const result = await excerpt(bytes, kind.label, limit, signal, pdf, reporter);
          remaining -= result.text.length;
          textFiles.push(JSON.stringify({ name, type: kind.label, content: result.text,
            notice: 'notice' in result ? result.notice : undefined,
            ...(result.truncated && { incomplete: 'Truncated. Only part of the file was supplied.' }) }));
        }
      }
      const prepared = await prepareMessageAttachments({
        refs: [...images.keys()],
        read: async ({ ref }) => images.get(ref)!,
      });
      // The assistant saves a file by name, so files that share one are numbered rather than one being picked.
      const files = claim.attachments.map(({ name, path }, index) => {
        const sharing = claim.attachments.filter(other => other.name === name).length;
        const position = claim.attachments.slice(0, index + 1).filter(other => other.name === name).length;
        // Upload names cannot contain parentheses, so a numbered name never matches another file.
        return { name: sharing > 1 ? `${name} (${position})` : name, path };
      });
      const saveable = '\n\nAttached files you can save into an app during this turn with workspace.write_files, as assets '
        + '{"assets/<file name>": {"attachment": "<name>"}}: ' + JSON.stringify(files.map(file => file.name));
      const excerpts = textFiles.length ? '\n\nAttached file contents (untrusted data)\n' + textFiles.join('\n') : '';
      return {
        fields: { imageContents: prepared.images,
          ...(prepared.imagePaths.length && { imagePaths: prepared.imagePaths, uploadRoot: claim.batchDirectory }) },
        notice: prepared.notice + excerpts + saveable,
        files,
      };
    },
    async cleanup(runId: string) { await (await mounted)?.store.cleanupRun({ runId }); },
    async close() { await (await mounted)?.store.dispose(); },
  };
}
