import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { Readable } from 'node:stream';
import { readBodyBytes } from '@jini-ai/core/contracts/server';
import { hasJpegSignature, hasPngSignature } from '@jini-ai/core/primitives';
import { writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { maxReferenceBytes, maxReferenceSide, referenceSize, type ImageMime, type ReferenceImage } from '../contract.ts';
import { type createBoardStore, invalid } from './store.ts';

export type BodyStream = Readable;

export async function boundedBody(request: BodyStream, max: number) {
  // Uploaded and in-memory images share this path. Core reads the bytes while the caller owns the transport.
  // Node and DOM declarations differ for the same Web stream at runtime.
  const body = Readable.toWeb(request, { strategy: { highWaterMark: 0 } }) as unknown as ReadableStream<Uint8Array>;
  const init = { method: 'POST', body, duplex: 'half' };
  const result = await readBodyBytes({ request: new Request('http://localhost', init) }, { maxBytes: max });
  if (!result.ok) invalid('The payload is too large.');
  return Buffer.from(result.value.buffer, result.value.byteOffset, result.value.byteLength);
}

export function imageHeader(bytes: Buffer): { mimeType: ImageMime; width: number; height: number } {
  const mimeType = hasPngSignature({ body: bytes }) ? 'image/png' : hasJpegSignature({ body: bytes }) ? 'image/jpeg' : undefined;
  let width = 0;
  let height = 0;
  if (mimeType === 'image/png' && bytes.length >= 33 && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else if (mimeType === 'image/jpeg') {
    // Scan marker segments to the first Start of Frame, without decompressing untrusted pixels.
    let offset = 2;
    while (offset + 4 < bytes.length && bytes[offset++] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        height = bytes.readUInt16BE(offset + 3);
        width = bytes.readUInt16BE(offset + 5);
        break;
      }
      offset += length;
    }
  }
  if ((mimeType !== 'image/png' && mimeType !== 'image/jpeg') || !width || !height) invalid('Choose a valid PNG or JPEG image.');
  if (width > maxReferenceSide || height > maxReferenceSide) invalid('Images can be at most 8000 pixels on each side.');
  return { mimeType, width, height };
}

export function designAssets(store: ReturnType<typeof createBoardStore>) {
  async function assetPath(id: string, boardId: string, asset: ReferenceImage) {
    return store.resolvePath(id, store.designId(boardId, 'board') + '.assets',
      store.designId(asset.id, 'asset') + (asset.mimeType === 'image/png' ? '.png' : '.jpg'));
  }
  return {
    async add(id: string, boardId: string, name: string, request: BodyStream, signal: AbortSignal) {
      const bytes = await boundedBody(request, maxReferenceBytes);
      const header = imageHeader(bytes);
      return store.change(id, boardId, signal, async board => {
        const assets = board.assets ??= [];
        if (assets.length >= 20) invalid('A board can hold up to 20 reference images.');
        const x = Math.min(0, ...board.screens.map(screen => screen.x), ...assets.map(asset => asset.x))
          - referenceSize(header).width - (board.screens.length || assets.length ? 42 : 0);
        const y = Math.min(0, ...board.screens.map(screen => screen.y));
        const asset: ReferenceImage = { id: randomUUID(), name: name.replace(/[\x00-\x1f/\\]/g, '').trim().slice(0, 120) || 'Reference image',
          ...header, x: board.screens.length || assets.length ? x : 0, y };
        await writeFileAtomicAsync({ filePath: await assetPath(id, boardId, asset), content: bytes }, { createParent: true });
        assets.push(asset);
        return asset;
      });
    },
    /** Adds a reference image from one of the app's own files: a PNG or JPEG, or a source module exporting a base64 image data URI. */
    async addFromAppFile(id: string, boardId: string, path: string, name: string | undefined, signal: AbortSignal) {
      const file = await store.resolveAppFile(id, path);
      const info = await stat(file).catch(() => undefined);
      if (!info?.isFile()) invalid('No file at ' + path + ' in this app.');
      if (info.size > maxReferenceBytes * 1.4 + 4096) invalid('That file is too large for a board image.');
      let bytes = await readFile(file);
      if (!hasPngSignature({ body: bytes }) && !hasJpegSignature({ body: bytes })) {
        const uri = /data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=\s]+)/.exec(bytes.toString('utf8'));
        if (!uri) invalid(path + ' is not a PNG or JPEG, and holds no base64 image data URI.');
        bytes = Buffer.from(uri[1].replace(/\s/g, ''), 'base64');
      }
      return this.add(id, boardId, name ?? basename(path), Readable.from([bytes]), signal);
    },
    async read(id: string, boardId: string | undefined, assetId: unknown) {
      const assetKey = store.designId(assetId, 'asset');
      const boards = boardId ? [{ id: boardId }] : await store.list(id);
      for (const { id: key } of boards) {
        const asset = (await store.read(id, key)).assets?.find(item => item.id === assetKey);
        if (asset) return { asset, bytes: await readFile(await assetPath(id, key, asset)) };
      }
      return invalid('Reference image not found on this app’s boards.');
    },
  };
}
