// jini-first: glue — resolve Jenzi app picture paths into the data URLs already allowed by the Design iframe.
import { hasJpegSignature, hasPngSignature } from '@jini-ai/core/primitives';
import { parse } from 'parse5';
import { invalid } from './store.ts';

export const maxScreenHtml = 1_000_000;
export type ReadScreenAsset = (appId: string, path: string, maxBytes: number, signal: AbortSignal) => Promise<Uint8Array | undefined>;

const appPicture = /^(?:(?:apps\/)?(?:web|mobile)\/)?assets\/.+\.(?:png|jpe?g)$/i;

export async function embedAppScreenPictures(html: string, appId: string, signal: AbortSignal, read: ReadScreenAsset) {
  if (!/<img\b/i.test(html)) return html;
  const nodes = [...parse(html, { sourceCodeLocationInfo: true }).childNodes];
  const pictures = new Map<string, string | undefined>();
  const edits: { start: number; end: number; replacement: string }[] = [];
  let length = html.length;
  for (const node of nodes) {
    if (!('tagName' in node)) continue;
    for (const child of node.childNodes) nodes.push(child);
    if (node.tagName !== 'img' || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    const path = node.attrs.find(attr => attr.name === 'src')?.value.replace(/^\.\//, '');
    const range = node.sourceCodeLocation?.attrs?.src;
    if (!path || !range || !appPicture.test(path)) continue;
    if (!pictures.has(path)) {
      const bytes = await read(appId, path, Math.floor(maxScreenHtml * 3 / 4), signal);
      const mime = bytes && (hasPngSignature({ body: bytes }) ? 'image/png'
        : hasJpegSignature({ body: bytes }) ? 'image/jpeg' : undefined);
      pictures.set(path, bytes && mime ? `src="data:${mime};base64,${Buffer.from(bytes).toString('base64')}"` : undefined);
    }
    const replacement = pictures.get(path);
    if (!replacement) continue;
    length += replacement.length - (range.endOffset - range.startOffset);
    if (length > maxScreenHtml) invalid('The screen and its embedded pictures exceed the screen HTML limit.');
    edits.push({ start: range.startOffset, end: range.endOffset, replacement });
  }
  if (!edits.length) return html;
  const parts: string[] = [];
  let offset = 0;
  for (const { start, end, replacement } of edits.sort((a, b) => a.start - b.start)) {
    parts.push(html.slice(offset, start), replacement);
    offset = end;
  }
  return parts.join('') + html.slice(offset);
}
