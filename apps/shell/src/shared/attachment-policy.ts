import { hasGifSignature, hasJpegSignature, hasPngSignature, hasWebpSignature } from '@jini-ai/core/primitives';

export const maxAttachmentBytes = 4_000_000;
export const maxBatchBytes = 12_000_000;
export const maxFiles = 6;
export const maxTextBytes = 8_000;
export const attachmentHint = 'PNG, JPEG, GIF or WebP up to 4 MB, or UTF-8 text up to 8 KB. Up to 6 files and 12 MB per message.';

const imageSignatures = [
  ['image/png', hasPngSignature], ['image/jpeg', hasJpegSignature],
  ['image/gif', hasGifSignature], ['image/webp', hasWebpSignature],
] as const;

export function attachmentImageType(bytes: Uint8Array) {
  return imageSignatures.find(([, matches]) => matches({ body: bytes }))?.[0];
}

/** Use the same byte-based plain-text policy in the composer and at server claim. */
export function attachmentText(bytes: Uint8Array) {
  if (bytes.length > maxTextBytes || bytes.includes(0)) return undefined;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return undefined; }
}
