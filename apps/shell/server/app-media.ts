// jini-first: glue — binds the files in one Jenzi app's media folder to Jini's library rows.
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { type MediaAsset, type MediaMetadataPatch } from '@jini-ai/admin/media';
import { parseEmbedHtmlAttributes } from '@jini-ai/cms/widgets/markers';
import { sniffContentType } from '@jini-ai/cms/media';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock } from '@jini-ai/platform/fs';
import { createLocalFsObjectStore } from '@jini-ai/platform/object-store';
import { BadRequest } from './bad-request.ts';

const maxMediaBytes = 48 * 1024 * 1024;
export const maxAppMediaRequestBytes = Math.ceil(maxMediaBytes / 3) * 4 + 32_768;
const maxMetadataBytes = 16_384;
const pathName = /^(?![. ])[^/\\\p{Cc}<>:"|?*]{1,160}(?<![. ])$/u;
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder('utf-8', { fatal: true });
const metadataFields = ['title', 'alt', 'caption', 'credit', 'description', 'width', 'height', 'cssClass', 'htmlAttributes', 'slug'] as const;
type Metadata = Pick<MediaMetadataPatch, typeof metadataFields[number]>;

export class AppMediaMissing extends Error {}
export class AppMediaConflict extends Error {}

function filename(name: unknown): string {
  if (typeof name !== 'string' || !pathName.test(name) || Buffer.byteLength(name) > 240
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new BadRequest('Choose a file with a portable name.');
  }
  return name;
}

async function present(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

function validateDimension(value: unknown) {
  if (value === null) return;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 100_000) {
    throw new BadRequest('Expected a positive Media dimension.');
  }
}

function validateMetadataField(key: keyof Metadata, value: unknown) {
  if (key === 'width' || key === 'height') return validateDimension(value);
  if (typeof value !== 'string' || value.length > 1000) throw new BadRequest('Media text fields may contain up to 1,000 characters.');
  if (key === 'htmlAttributes' && parseEmbedHtmlAttributes({ text: value }).error) {
    throw new BadRequest('These HTML attributes are not supported.');
  }
}

function metadataPatch(input: unknown, previous: Metadata = {}): Metadata {
  if (input === undefined) return previous;
  if (!input || typeof input !== 'object') throw new BadRequest('Expected Media metadata.');
  const result: Metadata = { ...previous };
  for (const key of metadataFields) {
    if (!Object.hasOwn(input, key)) continue;
    const value = Reflect.get(input, key);
    validateMetadataField(key, value);
    Object.assign(result, { [key]: value });
  }
  if (Buffer.byteLength(JSON.stringify(result)) > maxMetadataBytes) throw new BadRequest('The Media metadata is too large.');
  return result;
}

function mediaOperation(op: unknown) {
  if (op !== 'delete' && op !== 'upload' && op !== 'replace' && op !== 'update') throw new BadRequest('Unknown Media action.');
  return op;
}

function mediaName(op: ReturnType<typeof mediaOperation>, input: Record<string, unknown>) {
  const upload = input.upload;
  return filename(op === 'upload' && upload && typeof upload === 'object' ? Reflect.get(upload, 'filename') : input.id);
}

/** The library of a usable app, for the Media screen's route and the assistant's tools. */
export async function readyAppMedia(profile: string, id: string, readApp: (id: string) => Promise<{ id: string; facesError?: unknown }>) {
  const app = await readApp(id);
  if (app.id !== id || app.facesError) throw new AppMediaMissing('This app does not have a usable workspace.');
  return openAppMedia(profile, id);
}

export async function openAppMedia(profile: string, id: string) {
  const home = await realpath(profile);
  const appRoot = join(home, id);
  if (!(await present(appRoot))?.isDirectory() || await realpath(appRoot) !== appRoot) {
    throw new AppMediaMissing('App not found.');
  }
  const directory = join(appRoot, 'media');
  const sidecar = join(appRoot, 'media-metadata');
  async function verifyDirectory(path: string) {
    const current = await present(path);
    if (current && (!current.isDirectory() || await realpath(path) !== path)) {
      throw new BadRequest('Invalid app Media folder.');
    }
    return Boolean(current);
  }
  const files = createLocalFsObjectStore({ rootDir: directory });
  const details = createLocalFsObjectStore({ rootDir: sidecar });
  const reader = createGuardedFileReader({ rootPath: directory, denyRules: { segments: new Set(), filenamePatterns: [] },
    filesystem: createNodeGuardedReaderFilesystem({}),
    limits: { maxFileBytes: maxMediaBytes, binarySniffBytes: 1024, maxListedFiles: 1, maxWalkDepth: 1, maxWalkEntries: 1 },
  });

  async function content(name: string) {
    if (!await verifyDirectory(directory) || !(await present(join(directory, name)))?.isFile()) {
      throw new AppMediaMissing('File not found.');
    }
    return reader.readBytes({ relativePath: name, maxBytes: maxMediaBytes });
  }

  const detailsKey = (name: string) => digest(name) + '.json';
  async function metadata(name: string): Promise<Metadata> {
    if (!await verifyDirectory(sidecar)) return {};
    const key = detailsKey(name);
    const size = await details.head({ key });
    if (!size) return {};
    if (size.size > maxMetadataBytes) throw new BadRequest('Invalid app Media metadata.');
    const bytes = await details.get({ key });
    return bytes ? metadataPatch(JSON.parse(decoder.decode(bytes))) : {};
  }

  function asset(name: string, bytes: Uint8Array, meta: Metadata): MediaAsset {
    const sha256 = digest(bytes);
    // Use the same field order as a fresh metadata read, even when edits added fields out of order.
    const versionData = JSON.stringify(meta, [...metadataFields]);
    return { ...meta, id: name, title: meta.title ?? name, alt: meta.alt ?? '', caption: meta.caption ?? '', credit: meta.credit ?? '',
      sha256, contentType: sniffContentType({ bytes }), publicUrl: null, byteSize: bytes.byteLength,
      status: 'active', createdAt: '', updatedAt: '', version: Number.parseInt(digest(sha256 + versionData).slice(0, 12), 16) };
  }

  function uploaded(value: unknown) {
    if (!value || typeof value !== 'object' || !('dataBase64' in value) || typeof value.dataBase64 !== 'string'
        || value.dataBase64.length > Math.ceil(maxMediaBytes / 3) * 4) throw new BadRequest('Choose a Media file under 48 MiB.');
    const bytes = Buffer.from(value.dataBase64, 'base64');
    if (!bytes.length || bytes.byteLength > maxMediaBytes || bytes.toString('base64') !== value.dataBase64) {
      throw new BadRequest('Choose a nonempty Media file under 48 MiB.');
    }
    return bytes;
  }

  async function saveMetadata(name: string, meta: Metadata) {
    await details.put({ key: detailsKey(name), bytes: Buffer.from(JSON.stringify(meta)) });
  }

  async function removeMetadata(name: string) {
    if (await verifyDirectory(sidecar)) await details.delete({ key: detailsKey(name) });
  }

  async function updateMetadata(name: string, patch: unknown) {
    const previous = await metadata(name);
    const bytes = await content(name);
    const current = asset(name, bytes, previous);
    if (patch && typeof patch === 'object' && 'expectedVersion' in patch &&
        patch.expectedVersion !== current.version) throw new AppMediaConflict('The Media file changed. Reload it before editing.');
    const meta = metadataPatch(patch, previous);
    await saveMetadata(name, meta);
    return asset(name, bytes, meta);
  }

  async function writeFile(name: string, input: Record<string, unknown>, create: boolean) {
    const previous = create ? {} : await metadata(name);
    const bytes = uploaded(input.upload);
    const meta = create ? metadataPatch(input.patch) : previous;
    if (create) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await removeMetadata(name);
      if (Object.keys(meta).length) {
        await mkdir(sidecar, { recursive: true, mode: 0o700 });
        await saveMetadata(name, meta);
      }
    }
    const result = await files.put({ key: name, bytes }, { ifAbsent: create });
    if (!result.written) throw new BadRequest('A Media file with that name already exists. Use Replace file.');
    return asset(name, bytes, meta);
  }

  return {
    async list(): Promise<MediaAsset[]> {
      if (!await verifyDirectory(directory)) return [];
      const rows: MediaAsset[] = [];
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const name = filename(entry.name);
        rows.push(asset(name, await content(name), await metadata(name)));
      }
      return rows;
    },
    async original(id: string) {
      const bytes = await content(filename(id));
      const type = sniffContentType({ bytes });
      const inline = type !== 'image/svg+xml' && /^(?:image|audio|video)\//.test(type);
      return { bytes, headers: { 'Content-Type': inline ? type : 'application/octet-stream',
        'Content-Disposition': inline ? 'inline' : 'attachment',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" } };
    },
    write(input: Record<string, unknown>) {
      return withFileLock({ lockPath: join(appRoot, '.media.lock'), async run() {
        const op = mediaOperation(input.operation);
        const name = mediaName(op, input);
        const existing = await verifyDirectory(directory) ? await present(join(directory, name)) : undefined;
        if (existing && !existing.isFile()) throw new BadRequest('Choose a regular Media file.');
        if (op === 'delete') {
          if (existing) await files.delete({ key: name });
          await removeMetadata(name);
          return { purged: true };
        }
        if (op === 'upload') {
          if (existing) throw new BadRequest('A Media file with that name already exists. Use Replace file.');
          return writeFile(name, input, true);
        }
        if (!existing) throw new AppMediaMissing('File not found.');
        if (op === 'update') return updateMetadata(name, input.patch);
        return writeFile(name, input, false);
      } });
    },
  };
}
