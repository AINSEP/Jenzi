import { hasGifSignature, hasJpegSignature, hasPngSignature, hasWebpSignature } from '@jini-ai/core/primitives';
import { detectUnicodeEncoding } from '@jini-ai/core/text';

export const maxAttachmentBytes = 4_000_000;
export const maxBatchBytes = 12_000_000;
export const maxFiles = 6;
/** Longer text and PDFs go through bounded extraction after the host claims the upload. */
export const maxInlineTextBytes = 64_000;
export const attachmentHint = 'PNG, JPEG, GIF, WebP, PDF or UTF-8 text, up to 4 MB each. Up to 6 files and 12 MB per message.';

const imageSignatures = [
  ['image/png', hasPngSignature], ['image/jpeg', hasJpegSignature],
  ['image/gif', hasGifSignature], ['image/webp', hasWebpSignature],
] as const;

export function attachmentImageType(bytes: Uint8Array) {
  return imageSignatures.find(([, matches]) => matches({ body: bytes }))?.[0];
}

/** UTF-8, or UTF-16 that starts with a byte-order mark, as spreadsheet apps export it. */
function textFile(bytes: Uint8Array) {
  const encoding = detectUnicodeEncoding({ bytes });
  // UTF-16 text has zero bytes of its own. Without a mark, they mean a binary file.
  if (encoding === 'utf-8' && bytes.includes(0)) return undefined;
  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return { content, label: encoding === 'utf-8' ? 'UTF-8 text' as const : 'UTF-16 text' as const };
  } catch { return undefined; }
}

const pdfSignature = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

export type AttachmentKind =
  | { kind: 'image'; mimeType: string }
  | { kind: 'text'; content: string }
  /** Only the host reads claimed bytes. No file path goes into the model prompt. */
  | { kind: 'file'; label: 'PDF' | 'UTF-8 text' | 'UTF-16 text' };

/** Use the same byte-based policy in the composer and at server claim. Undefined: a binary file Jenzi cannot pass on. */
export function attachmentKind(bytes: Uint8Array): AttachmentKind | undefined {
  const mimeType = attachmentImageType(bytes);
  if (mimeType) return { kind: 'image', mimeType };
  if (pdfSignature.every((byte, index) => bytes[index] === byte)) return { kind: 'file', label: 'PDF' };
  const text = textFile(bytes);
  if (!text) return undefined;
  return bytes.length <= maxInlineTextBytes ? { kind: 'text', content: text.content } : { kind: 'file', label: text.label };
}
