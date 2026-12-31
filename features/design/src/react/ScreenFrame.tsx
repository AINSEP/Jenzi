import { inlineScreenAssets } from '@jini-ai/canvas/adapters/browser-capture';
import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import { frames, type Screen } from '../contract';

// Both the board and rasterizer use this document. Keep interactive/browser-routing
// elements out even though the iframe also denies scripts, forms and all network I/O.
export function screenDocument(html: string, resources?: Screen['resources']) {
  const approved = new Set<string>();
  if (resources) {
    const assets = new Map(Object.entries(resources).map(([key, { mime, data }]) => {
      approved.add(`data:${mime};base64,${data}`);
      return [key, { mime, bytes: Uint8Array.from(atob(data), char => char.charCodeAt(0)) }] as const;
    }));
    html = inlineScreenAssets({ html, assets, document });
  }
  const localCss = (css: string) => filterCss(css, approved);
  const doc = parse(html);
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode) => {
    parent.childNodes = parent.childNodes.filter(node => {
      if (!('tagName' in node)) return true;
      if (node.namespaceURI === svgNamespace) return svgTags.has(node.tagName) ||
        node.tagName === 'image' && node.attrs.some(attr => attr.name === 'href' && approved.has(attr.value));
      return !('namespaceURI' in parent && parent.namespaceURI === svgNamespace) &&
        node.namespaceURI === htmlNamespace && !blockedTags.has(node.tagName);
    });
    for (const node of parent.childNodes) {
      if (!('tagName' in node)) continue;
      if (node.namespaceURI === svgNamespace) {
        node.attrs = node.attrs.filter(attr => !attr.namespace && svgAttributes.has(attr.name)
          || node.tagName === 'image' && attr.name === 'href' && approved.has(attr.value))
          .map(attr => attr.name === 'fill' || attr.name === 'stroke' ? { ...attr, value: localCss(attr.value) } : attr);
        visit(node);
        continue;
      }
      node.attrs = node.attrs.filter(attr => !attr.name.startsWith('on') && !blockedAttributes.has(attr.name)
        && (attr.name !== 'src' || node.tagName === 'img' && (inlinePicture.test(attr.value) || approved.has(attr.value) && attr.value.startsWith('data:image/'))))
        .map(attr => attr.name === 'style' ? { ...attr, value: localCss(attr.value) } : attr);
      if (node.tagName === 'style') {
        for (const child of node.childNodes) if ('value' in child) child.value = localCss(child.value);
      }
      visit(node);
    }
  };
  visit(doc);
  const output = serialize(doc).replace('<head>', `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'"><style>html,body{margin:0;min-height:100%;box-sizing:border-box}body{font:16px system-ui;color:#192031;background:white}</style>`);
  return output.startsWith('<!DOCTYPE') ? output : '<!doctype html>' + output;
}

// A picture carried inside the screen itself. Nothing here can reach the network.
const inlinePicture = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const htmlNamespace = 'http://www.w3.org/1999/xhtml';
const svgNamespace = 'http://www.w3.org/2000/svg';
// Geometry only. Leave out links, external images, animation, and foreign HTML
// in both the opaque board iframe and the same-origin measurement copy.
const svgTags = new Set(['svg', 'g', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const svgAttributes = new Set(['class', 'role', 'aria-label', 'aria-hidden', 'viewBox', 'width', 'height',
  'preserveAspectRatio', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points',
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule', 'transform']);
const blockedTags = new Set(['script', 'base', 'link', 'meta', 'iframe', 'frame', 'frameset', 'object', 'embed', 'portal', 'form', 'template', 'audio', 'video', 'source', 'noscript']);
const blockedAttributes = new Set(['href', 'srcset', 'ping', 'action', 'formaction', 'background', 'is', 'srcdoc', 'poster']);

// CSS escapes and comments can disguise a network-bearing token. The CSP is
// authoritative, but remove these declarations to avoid predictable console noise.
function filterCss(css: string, approved: Set<string>) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\\/g, '')
    .replace(/@import\b[^;]*(?:;|$)/gi, '')
    .replace(/\b(?:url|(?:-webkit-)?image-set)\s*\([^)]*\)/gi, token => keepInlinePicture(token, approved));
}

// Base64 has no quotes, brackets or `*`, so the passes above cannot split a data URL.
function keepInlinePicture(token: string, approved: Set<string>) {
  const target = /^url\(\s*(["']?)([^"')]*)\1\s*\)$/i.exec(token)?.[2];
  return target && (inlinePicture.test(target) || approved.has(target)) ? token : 'none';
}

/** A screen card on the board. Build in app lives in the inspector: the board editor owns pointer input on cards. */
export function ScreenFrame({ screen }: { screen: Screen }) {
  return <article className="design-screen">
    <header><strong>{screen.title}</strong><span>{screen.frame} · {frames[screen.frame].width} px · Static mockup</span></header>
    <iframe title={screen.title} sandbox="" srcDoc={screenDocument(screen.html, screen.resources)}
      width={frames[screen.frame].width} height={screen.contentHeight} tabIndex={-1} />
  </article>;
}
