import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createUnpdfDocumentTextExtractor } from '@jini-ai/cms/media/plugins/document-text/unpdf';
import { expect, it } from 'vitest';

const shell = new URL('../package.json', import.meta.url);

// Attached PDFs are read through `unpdf`, which the cms package leaves to its host to install.
it('the desktop app lists and resolves the PDF reader it asks Jini to use', () => {
  const manifest = JSON.parse(readFileSync(shell, 'utf8')) as { dependencies: Record<string, string> };
  expect(manifest.dependencies.unpdf).toBeDefined();
  expect(() => createRequire(shell).resolve('unpdf')).not.toThrow();
});

it('an attached PDF still yields its text', async () => {
  const stream = 'BT /F1 12 Tf 20 100 Td (Birch room seats 17) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let data = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const offset = data.length;
    data += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = data.length;
  data += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) data += `${String(offset).padStart(10, '0')} 00000 n \n`;
  data += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const extracted = await createUnpdfDocumentTextExtractor({}).extract({
    bytes: new TextEncoder().encode(data), limits: { maxCharacters: 1000, maxPages: 5 },
  });
  expect(extracted.text).toContain('Birch room seats 17');
});
