import { expect, test, vi } from 'vitest';
import { screenDocument } from '../src/react/ScreenFrame.tsx';

const inline = vi.hoisted(() => vi.fn());
vi.mock('@jini-ai/canvas/adapters/browser-capture', () => ({ inlineScreenAssets: inline }));

const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

test('a screen keeps pictures carried inside it, as img tags and as backgrounds', () => {
  const html = screenDocument(`<style>.a{background-image:url("${picture}")}</style>`
    + `<div style="background:url(${picture}) center/cover">x</div><img src="${picture}">`);
  expect(html.split(picture)).toHaveLength(4);
});

test('a screen still drops pictures that would load from somewhere else', () => {
  const html = screenDocument('<style>.a{background:url(https://example.com/a.png)}.b{background:url("data:text/html;base64,AAAA")}</style>'
    + '<img src="https://example.com/a.png">');
  expect(html).not.toContain('example.com/a.png');
  expect(html).not.toContain('data:text/html');
});

test('the shared board and capture document allows only the approved inline SVG and font data', () => {
  const logo = 'data:image/svg+xml;base64,PHN2Zy8+';
  const font = 'data:font/woff2;base64,d09GMg==';
  const html = screenDocument(`<img src="${logo}"><style>@font-face{src:url("${font}")}</style>`);
  expect(html).not.toContain(logo);
  expect(html).not.toContain(font);
});

test('passes exact app references and bytes to canvas and retains its embedded results', () => {
  const resources = {
    'assets/logo.svg': { mime: 'image/svg+xml' as const, data: 'PHN2Zy8+' },
    './assets/type.woff2': { mime: 'font/woff2' as const, data: 'd09GMg==' },
  };
  const source = '<img src="assets/logo.svg"><style>@font-face{src:url("./assets/type.woff2")}</style>';
  const embedded = '<img src="data:image/svg+xml;base64,PHN2Zy8+"><style>@font-face{src:url("data:font/woff2;base64,d09GMg==")}</style>';
  inline.mockReturnValueOnce(embedded);
  vi.stubGlobal('document', {});
  try {
    const html = screenDocument(source, resources);
    expect(inline).toHaveBeenCalledWith({ html: source, document, assets: new Map([
      ['assets/logo.svg', { mime: 'image/svg+xml', bytes: new TextEncoder().encode('<svg/>') }],
      ['./assets/type.woff2', { mime: 'font/woff2', bytes: new TextEncoder().encode('wOF2') }],
    ]) });
    expect(html).toContain('font-src data:');
    expect(html).toContain('data:image/svg+xml;base64,PHN2Zy8+');
    expect(html).toContain('data:font/woff2;base64,d09GMg==');
  } finally { vi.unstubAllGlobals(); }
});
