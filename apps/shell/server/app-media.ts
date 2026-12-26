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
const pathName = /^(?![. ])[^/\\\x00-\x1f\x7f<>:"|?*]{1,160}(?<![. ])$/u;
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

function metadataPatch(input: unknown, previous: Metadata = {}): Metadata {
  if (input === undefined) return previous;
  if (!input || typeof input !== 'object') throw new BadRequest('Expected Media metadata.');
  const result: Metadata = { ...previous };
  for (const key of metadataFields) {
    if (!Object.hasOwn(input, key)) continue;
    const value = Reflect.get(input, key);
    if (key === 'width' || key === 'height') {
      if (value !== null && (!Number.isSafeInteger(value) || value < 1 || value > 100_000)) {
        throw new BadRequest('Expected a positive Media dimension.');
      }
    } else if (typeof value !== 'string' || value.length > 1000) throw new BadRequest('Media text fields may contain up to 1,000 characters.');
    if (key === 'htmlAttributes' && parseEmbedHtmlAttributes({ text: value }).error) {
      throw new BadRequest('These HTML attributes are not supported.');
    }
    Object.assign(result, { [key]: value });
  }
  if (Buffer.byteLength(JSON.stringify(result)) > maxMetadataBytes) throw new BadRequest('The Media metadata is too large.');
  return result;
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
    return { ...meta, id: name, title: meta.title ?? name, alt: meta.alt ?? '', caption: meta.caption ?? '', credit: meta.credit ?? '',
      sha256, contentType: sniffContentType({ bytes }), publicUrl: null, byteSize: bytes.byteLength,
      status: 'active', createdAt: '', updatedAt: '', version: Number.parseInt(digest(sha256 + JSON.stringify(meta)).slice(0, 12), 16) };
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
        const op = input.operation;
        if (op !== 'delete' && op !== 'upload' && op !== 'replace' && op !== 'update') throw new BadRequest('Unknown Media action.');
        const name = filename(op === 'upload' && input.upload && typeof input.upload === 'object'
          ? Reflect.get(input.upload, 'filename') : input.id);
        const existing = await verifyDirectory(directory) ? await present(join(directory, name)) : undefined;
        if (existing && !existing.isFile()) throw new BadRequest('Choose a regular Media file.');
        if (op === 'delete') {
          if (existing) await files.delete({ key: name });
          if (await verifyDirectory(sidecar)) await details.delete({ key: detailsKey(name) });
          return { purged: true };
        }
        if (op === 'upload' && existing) throw new BadRequest('A Media file with that name already exists. Use Replace file.');
        if (op !== 'upload' && !existing) throw new AppMediaMissing('File not found.');
        const previous = op === 'upload' ? {} : await metadata(name);
        if (op === 'update') {
          const bytes = await content(name);
          const current = asset(name, bytes, previous);
          if (input.patch && typeof input.patch === 'object' && 'expectedVersion' in input.patch &&
              input.patch.expectedVersion !== current.version) throw new AppMediaConflict('The Media file changed. Reload it before editing.');
          const meta = metadataPatch(input.patch, previous);
          await details.put({ key: detailsKey(name), bytes: Buffer.from(JSON.stringify(meta)) });
          return asset(name, bytes, meta);
        }
        const bytes = uploaded(input.upload);
        const meta = op === 'upload' ? metadataPatch(input.patch) : previous;
        if (op === 'upload') {
          await mkdir(directory, { recursive: true, mode: 0o700 });
          if (await verifyDirectory(sidecar)) await details.delete({ key: detailsKey(name) });
          if (Object.keys(meta).length) {
            await mkdir(sidecar, { recursive: true, mode: 0o700 });
            await details.put({ key: detailsKey(name), bytes: Buffer.from(JSON.stringify(meta)) });
          }
        }
        const result = await files.put({ key: name, bytes }, { ifAbsent: op === 'upload' });
        if (!result.written) throw new BadRequest('A Media file with that name already exists. Use Replace file.');
        return asset(name, bytes, meta);
      } });
    },
  };
}
