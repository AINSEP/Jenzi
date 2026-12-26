// jini-first: glue — Give the shared media UI a private file library inside each app's data directory.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MediaAsset } from '@jini-ai/admin/media';
import { DEFAULT_MAX_UPLOAD_BYTES, decideMediaOriginalReply, inlineOriginalType, sniffContentType } from '@jini-ai/cms/media';
import { decodeStrictBase64 } from '@jini-ai/core/contracts/site/strict-base64';
import { parseRangeHeader } from '@jini-ai/http-kit/range';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { z } from 'zod';
import { BadRequest } from '../bad-request.ts';
import { appMediaPath } from '../../src/shared/paths.ts';
import { appIdPattern } from '../../src/shared/contracts.ts';

const maxBytes = DEFAULT_MAX_UPLOAD_BYTES;
// JSON escaping can expand each of the allowed metadata code units to six bytes.
const maxRecordBytes = 64 * 1024;
const maxBodyBytes = Math.ceil(maxBytes / 3) * 4 + maxRecordBytes;
export const appMediaPrefix = appMediaPath + '/';
const formats = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'video/mp4', 'video/webm']);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

class MediaRefusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const notFound = () => new MediaRefusal(404, 'Media file not found.');
const metadata = {
  title: z.string().trim().max(300), alt: z.string().trim().max(1000),
  caption: z.string().trim().max(2000), credit: z.string().trim().max(1000),
  description: z.string().trim().max(2000), slug: z.string().trim().max(120),
  width: z.number().int().positive().nullable(), height: z.number().int().positive().nullable(),
  cssClass: z.string().trim().max(1000).nullable(), htmlAttributes: z.string().trim().max(2000).nullable(),
};
const patchSchema = z.object({ ...metadata, expectedVersion: z.number().int().positive() }).partial();
const uploadSchema = z.object({
  filename: z.string().trim().min(1).max(255).regex(/^[^/\\\0]+$/),
  contentType: z.string().max(100),
  dataBase64: z.string().max(Math.ceil(maxBytes / 3) * 4),
  ...z.object(metadata).partial().shape,
});
const recordSchema = z.object({
  ...z.object(metadata).partial().shape,
  id: z.string().regex(appIdPattern), blob: z.string().regex(appIdPattern),
  title: metadata.title, alt: metadata.alt, caption: metadata.caption, credit: metadata.credit,
  contentType: z.string(), status: z.literal('active'), publicUrl: z.null(), sha256: z.string(),
  byteSize: z.number(), createdAt: z.string(), updatedAt: z.string(), version: z.number().int().positive(),
});
type RecordOnDisk = z.infer<typeof recordSchema>;

async function stat(path: string) {
  try { return await lstat(path); }
  catch (error) { if (!missing(error)) throw error; }
}

async function checkDirectory(path: string) {
  const info = await stat(path);
  if (info && !info.isDirectory()) throw notFound();
  return Boolean(info);
}

function mediaView({ blob: _blob, ...asset }: RecordOnDisk): MediaAsset { return asset; }

function requireLocalMetadata({ htmlAttributes }: { htmlAttributes?: string | null }) {
  if (htmlAttributes) throw new MediaRefusal(400, 'HTML attributes are unavailable for local library files.');
}

export function appMediaLibrary(appDirectory: string) {
  const root = join(appDirectory, 'media-library');
  const reader = createGuardedFileReader({ rootPath: root, filesystem: createNodeGuardedReaderFilesystem({}),
    denyRules: { segments: new Set(), filenamePatterns: [] },
    limits: { maxFileBytes: maxBytes, binarySniffBytes: 12, maxListedFiles: 1, maxWalkDepth: 1, maxWalkEntries: 1 },
  }, { descriptorRead: { rejectGrowth: true } });
  async function readFile(path: string, limit: number) {
    const info = await stat(join(root, path));
    if (!info?.isFile() || info.nlink !== 1) throw notFound();
    return reader.readBytes({ relativePath: path, maxBytes: limit });
  }
  const assetPath = (id: string) => {
    if (!appIdPattern.test(id)) throw notFound();
    return join(root, id);
  };
  async function hasLibrary() {
    return await checkDirectory(appDirectory) && await checkDirectory(root);
  }
  async function item(id: string) {
    const path = assetPath(id);
    if (!await checkDirectory(path)) throw notFound();
    try {
      const parsed = recordSchema.parse(JSON.parse(new TextDecoder().decode(await readFile(id + '/item.json', maxRecordBytes))));
      if (parsed.id !== id) throw notFound();
      return parsed;
    } catch (error) { if (missing(error)) throw notFound(); throw error; }
  }
  async function locked<T>(work: () => Promise<T>, create = false) {
    if (create) {
      if (!await checkDirectory(appDirectory)) throw notFound();
      await mkdir(root, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    }
    if (!await hasLibrary()) throw notFound();
    return withFileLock({ lockPath: join(root, '.catalog.lock'), run: work });
  }
  async function save(asset: RecordOnDisk) {
    await writeJsonFileAtomicAsync({ filePath: join(assetPath(asset.id), 'item.json'), data: asset },
      { mode: 0o600, refuseSymlink: true });
    return mediaView(asset);
  }
  async function upload(input: unknown, id?: string) {
    const { dataBase64, filename, contentType: _declared, ...patch } = uploadSchema.parse(input);
    requireLocalMetadata(patch);
    const bytes = decodeStrictBase64({ value: dataBase64 });
    if (!bytes?.byteLength || bytes.byteLength > maxBytes) throw new MediaRefusal(400, `Choose a file up to ${maxBytes / (1024 * 1024)} MiB.`);
    const contentType = sniffContentType({ bytes });
    if (!formats.has(contentType)) throw new MediaRefusal(400, 'Choose a supported image or video file.');
    return locked(async () => {
      const previous = id ? await item(id) : undefined;
      const assetId = previous?.id ?? randomUUID();
      const path = assetPath(assetId);
      if (!previous) await mkdir(path, { mode: 0o700 });
      const blob = randomUUID();
      const stamp = new Date().toISOString();
      const asset = {
        title: filename, alt: '', caption: '', credit: '', ...previous, ...patch,
        id: assetId, blob, contentType, status: 'active' as const, publicUrl: null,
        sha256: createHash('sha256').update(bytes).digest('hex'), byteSize: bytes.byteLength,
        createdAt: previous?.createdAt ?? stamp, updatedAt: stamp, version: (previous?.version ?? 0) + 1,
      };
      // Readers see the prior bytes until the atomic metadata update points to the complete new file.
      await writeFileAtomicAsync({ filePath: join(path, blob + '.bin'), content: bytes }, { mode: 0o600, refuseSymlink: true });
      const saved = await save(asset);
      if (previous) await rm(join(path, previous.blob + '.bin'), { force: true });
      return saved;
    }, id === undefined);
  }

  return {
    async list() {
      if (!await hasLibrary()) return [];
      const entries = await readdir(root, { withFileTypes: true });
      const items: MediaAsset[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !appIdPattern.test(entry.name)) continue;
        try { items.push(mediaView(await item(entry.name))); }
        catch (error) { if (!(error instanceof MediaRefusal && error.status === 404)) throw error; }
      }
      return items;
    },
    upload,
    update: (id: string, input: unknown) => locked(async () => {
      const previous = await item(id);
      const { expectedVersion, title, ...patch } = patchSchema.parse(input);
      requireLocalMetadata(patch);
      if (expectedVersion !== undefined && expectedVersion !== previous.version) {
        throw new MediaRefusal(409, 'This file changed. Reload it before saving.');
      }
      return save({ ...previous, ...patch,
        title: title || previous.title, updatedAt: new Date().toISOString(), version: previous.version + 1 });
    }),
    delete: (id: string) => locked(async () => {
      const path = assetPath(id);
      if (!await checkDirectory(path)) return { purged: false };
      // After an interrupted deletion the same directory remains eligible for retry.
      await rm(path, { recursive: true, force: true });
      return { purged: true };
    }),
    original: (id: string) => locked(async () => {
      const { blob } = await item(id);
      return readFile(id + '/' + blob + '.bin', maxBytes);
    }),
  };
}

function sendOriginal(response: ServerResponse, bytes: Uint8Array, rangeHeader?: string) {
  const sniffed = sniffContentType({ bytes });
  if (!formats.has(sniffed)) throw notFound();
  const reply = decideMediaOriginalReply({ deps: { parseRangeHeader }, bytes, rangeHeader, type: inlineOriginalType({ sniffed }) });
  for (const [key, value] of reply.headers) response.setHeader(key, value);
  response.setHeader('Cache-Control', 'private, no-store');
  response.writeHead(reply.status);
  response.end(reply.body);
}

type MediaRoutePorts = {
  dataDir: string;
  readApp(id: string): Promise<unknown>;
  readJson(request: IncomingMessage, maxBytes: number): Promise<unknown>;
  sendJson(response: ServerResponse, status: number, value: unknown): void;
};

function mediaAddress(path: string) {
  const [appId, itemId, action, extra] = path.slice(appMediaPrefix.length).split('/');
  if (!appIdPattern.test(appId) || extra !== undefined) throw notFound();
  if (itemId !== undefined && !appIdPattern.test(itemId)) throw notFound();
  return { appId, itemId, action };
}

function rejectMedia(error: unknown, response: ServerResponse, sendJson: MediaRoutePorts['sendJson']) {
  if (response.destroyed) return;
  if (response.headersSent) { response.destroy(); return; }
  if (error instanceof MediaRefusal) return sendJson(response, error.status, { error: error.message });
  if (error instanceof BadRequest) return sendJson(response, 400, { error: error.message });
  if (error instanceof z.ZodError) return sendJson(response, 400, { error: 'Check the media fields and file size.' });
  if (missing(error)) return sendJson(response, 404, { error: 'Media file or app not found.' });
  throw error;
}

export async function handleAppMedia({ request, response, path, allowed }: {
  request: IncomingMessage; response: ServerResponse; path: string; allowed: boolean;
}, { dataDir, readApp, readJson, sendJson }: MediaRoutePorts) {
  try {
    if (!allowed) throw new MediaRefusal(403, 'Open the media library from the local app.');
    const { appId, itemId, action } = mediaAddress(path);
    await readApp(appId);
    const library = appMediaLibrary(join(dataDir, appId));
    if (itemId && request.method === 'GET' && action === 'original') {
      return sendOriginal(response, await library.original(itemId), request.headers.range);
    }
    const result = await mediaAction(library, request.method, itemId, action, () => readJson(request, maxBodyBytes));
    sendJson(response, 200, result);
  } catch (error) { rejectMedia(error, response, sendJson); }
}

async function mediaAction(library: ReturnType<typeof appMediaLibrary>, method: string | undefined, id: string | undefined,
  action: string | undefined, input: () => Promise<unknown>) {
  if (id === undefined) {
    if (method === 'GET') return { media: await library.list() };
    if (method === 'POST') return { media: await library.upload(await input()) };
    throw notFound();
  }
  if (method === 'POST' && action === 'replace') return { media: await library.upload(await input(), id) };
  if (action !== undefined) throw notFound();
  if (method === 'PATCH') return { media: await library.update(id, await input()) };
  if (method === 'DELETE') return library.delete(id);
  throw notFound();
}
