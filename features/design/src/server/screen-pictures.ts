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

const screenTypes = {
  svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
} as const;

function screenReferences(html: string) {
  const references = new Set<string>();
  const css = (value: string) => {
    for (const match of value.matchAll(/\b(?:url|local)\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi)) {
      references.add(match[1] ?? match[2] ?? match[3].trim());
    }
  };
  const nodes = [...parse(html).childNodes];
  for (const node of nodes) {
    if (!('tagName' in node)) continue;
    for (const child of node.childNodes) nodes.push(child);
    const source = node.tagName === 'img' ? 'src' : node.tagName === 'image' ? 'href' : undefined;
    for (const attr of node.attrs) {
      if (attr.name === 'style') css(attr.value);
      if (attr.name === source) references.add(attr.value);
    }
    if (node.tagName === 'style') css(node.childNodes.map(child => 'value' in child ? child.value : '').join(''));
  }
  return references;
}

export async function screenResources(html: string, appId: string, signal: AbortSignal, read: ReadScreenAsset) {
  if (!/\.(?:svg|woff2?|ttf|otf)/i.test(html)) return;
  const resources: NonNullable<import('../contract.ts').Screen['resources']> = {};
  let length = html.length;
  for (const key of screenReferences(html)) {
    const path = key.replace(/^\.\//, '');
    const extension = /^(?:(?:apps\/)?(?:web|mobile)\/)?assets\/.+\.(svg|woff2?|ttf|otf)$/i.exec(path)?.[1].toLowerCase();
    if (!extension) continue;
    const bytes = await read(appId, path, Math.floor(maxScreenHtml * 3 / 4), signal);
    if (!bytes) continue;
    const data = Buffer.from(bytes).toString('base64');
    length += data.length;
    if (length > maxScreenHtml) invalid('The screen and its embedded pictures exceed the screen HTML limit.');
    resources[key] = { mime: screenTypes[extension as keyof typeof screenTypes], data };
  }
  return Object.keys(resources).length ? resources : undefined;
}
