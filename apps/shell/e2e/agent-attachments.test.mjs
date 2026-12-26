import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { phonePng } from './fixtures/phone-runtime.mjs';
import { setPermissions } from './fixtures/agent-permissions.mjs';

// ASCII-only PDF fixture with a real xref table. An empty stream has no embedded text.
function pdf(text, pageCount = 1) {
  const stream = text ? 'BT /F1 12 Tf 20 60 Td (' + text + ') Tj ET' : '';
  const pages = Array.from({ length: pageCount }, (_, index) => index + 6);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pages.map(page => page + ' 0 R').join(' ') + '] /Count ' + pageCount + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length 0 >>\nstream\n\nendstream',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    ...pages.map((_, index) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (index === pageCount - 1 ? '5' : '4') + ' 0 R >>'),
  ];
  let data = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = data.length;
    data += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return Buffer.from(data + 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + data.length + '\n%%EOF\n');
}

test('only approved text, PDF contents and inline pixels reach a locked Claude turn without upload paths',
  { timeout: 120_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const cli = join(fx.scratch, 'bin', 'claude');
    const original = await readFile(cli, 'utf8');
    const marker = 'record({ args, prompt, resume, session, cwd: process.cwd() });';
    assert.equal(original.split(marker).length, 2);
    // Inspect the real stdin envelope in the fixture. Only booleans leave the process.
    await writeFile(cli, original.replace(marker, `
      const parts = envelope.message.content;
      const text = parts.filter(item => item.type === 'text').map(item => item.text).join(' ');
      record({
        attachments: true, short: text.includes('short-birch-note'), long: text.includes('end-of-long-birch-note'),
        pdf: text.includes('Birch room seats 17'), image: parts.some(item => item.type === 'image' &&
          item.source?.media_type === 'image/png' && item.source.data === '${phonePng}'),
        incomplete: /truncat|incomplete|partial|omitted|only the first/i.test(text) && !text.includes('unbounded-tail'),
        empty: /no (?:readable |extractable |embedded )*text|cannot extract|image.only|scanned PDF/i.test(text),
        privatePath: text.includes('/uploads/') || text.includes('read with your own file tools'),
        locked: args.includes('--disallowedTools') && args.includes('Read') && args.includes('Bash'),
      });`));
    await setPermissions(fx.call, false);
    const { id } = await fx.call('apps.create', { name: 'Attachment review', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    const files = [
      { name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('short-birch-note') },
      { name: 'room.pdf', mimeType: 'application/pdf', buffer: pdf('Birch room seats 17', 101) },
      { name: 'long.txt', mimeType: 'text/plain', buffer: Buffer.from('x'.repeat(64_001) + 'end-of-long-birch-note') },
      { name: 'image.png', mimeType: 'image/png', buffer: Buffer.from(phonePng, 'base64') },
      { name: 'blank.pdf', mimeType: 'application/pdf', buffer: pdf('') },
      { name: 'large.txt', mimeType: 'text/plain', buffer: Buffer.from('y'.repeat(600_000) + 'unbounded-tail') },
    ];
    await dock.getByTestId('composer-attachment-input').setInputFiles(files);
    for (const { name } of files) await dock.getByRole('button', { name: 'Remove ' + name, exact: true }).waitFor();
    const request = tab.waitForRequest(req => req.url().endsWith('/api/tools/call') &&
      req.method() === 'POST' && req.postDataJSON().tool === 'agent.reply.start');
    await fx.send(tab, [], 'Read the approved attachments and summarize the room.');
    assert.equal((await request).postDataJSON().input.attachmentRefs.length, files.length);
    const launches = (await fx.log()).filter(row => row.attachments);
    assert.deepEqual(launches, [{ attachments: true, short: true, long: true, pdf: true, image: true,
      incomplete: true, empty: true, privatePath: false, locked: true }]);
  });
