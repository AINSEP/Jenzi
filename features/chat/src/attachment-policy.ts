import { hasGifSignature, hasJpegSignature, hasPngSignature, hasWebpSignature } from '@jini-ai/core/primitives';

export const maxAttachmentBytes = 4_000_000;
export const maxBatchBytes = 12_000_000;
export const maxFiles = 6;
/** Text up to this size goes into the message itself. Longer text, like a PDF, is handed to the engine by path. */
export const maxInlineTextBytes = 64_000;
export const attachmentHint = 'PNG, JPEG, GIF, WebP, PDF or UTF-8 text, up to 4 MB each. Up to 6 files and 12 MB per message.';

const imageSignatures = [
  ['image/png', hasPngSignature], ['image/jpeg', hasJpegSignature],
  ['image/gif', hasGifSignature], ['image/webp', hasWebpSignature],
] as const;

export function attachmentImageType(bytes: Uint8Array) {
  return imageSignatures.find(([, matches]) => matches({ body: bytes }))?.[0];
}

function utf8(bytes: Uint8Array) {
  if (bytes.includes(0)) return undefined;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return undefined; }
}

const pdfSignature = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

export type AttachmentKind =
  | { kind: 'image'; mimeType: string }
  | { kind: 'text'; content: string }
  /** The engine reads it from the upload folder with its own tools (owner 2026-12-16: PDFs and long text). */
  | { kind: 'file'; label: 'PDF' | 'UTF-8 text' };

/** Use the same byte-based policy in the composer and at server claim. Undefined: a binary file Jenzi cannot pass on. */
export function attachmentKind(bytes: Uint8Array): AttachmentKind | undefined {
  const mimeType = attachmentImageType(bytes);
  if (mimeType) return { kind: 'image', mimeType };
  if (pdfSignature.every((byte, index) => bytes[index] === byte)) return { kind: 'file', label: 'PDF' };
  const content = utf8(bytes);
  if (content === undefined) return undefined;
  return bytes.length <= maxInlineTextBytes ? { kind: 'text', content } : { kind: 'file', label: 'UTF-8 text' };
}
