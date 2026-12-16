import { expect, it } from 'vitest';
import { attachmentHint, attachmentKind, maxAttachmentBytes } from '../src/attachment-policy.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

// Owner 2026-12-16: PDFs and bigger text files reach the AI engine, which reads them with its own tools.
it('inlines short text, hands PDFs and long text to the engine by path, and refuses only other binary files', () => {
  expect(attachmentKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toMatchObject({ kind: 'image', mimeType: 'image/png' });
  expect(attachmentKind(bytes('hello'))).toEqual({ kind: 'text', content: 'hello' });
  const long = 'line of a long log file\n'.repeat(10_000);
  expect(long.length).toBeGreaterThan(64_000);
  expect(attachmentKind(bytes(long))).toEqual({ kind: 'file', label: 'UTF-8 text' });
  expect(attachmentKind(bytes('%PDF-1.7\n%âã\n1 0 obj\n'))).toEqual({ kind: 'file', label: 'PDF' });
  expect(attachmentKind(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 0xff]))).toBeUndefined();
  expect(maxAttachmentBytes).toBeGreaterThanOrEqual(4_000_000);
  expect(attachmentHint).toMatch(/PDF/);
});
