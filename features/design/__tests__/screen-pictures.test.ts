import { expect, test } from 'vitest';
import { screenDocument } from '../src/react/ScreenFrame.tsx';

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
