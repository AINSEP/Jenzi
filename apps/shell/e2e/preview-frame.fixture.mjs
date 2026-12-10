import assert from 'node:assert/strict';

// Open a loopback preview page in a sandboxed frame on the shell origin, as an outside page would show it.
export async function openPreviewFrame(page, shellOrigin, url) {
  assert.ok(url, 'Expected a preview URL from the build');
  const host = new URL('/preview-frame-test-host', shellOrigin).href;
  const entry = new URL('/src/app/main.tsx', shellOrigin).href;
  const skipShellMount = route => route.fulfill({ contentType: 'text/javascript', body: '' });
  // Use the real loopback document. A fulfilled navigation has no network
  // address space in Chrome and cannot load the separate local preview origin.
  await page.route(entry, skipShellMount);
  try { await page.goto(host, { waitUntil: 'domcontentloaded' }); }
  finally { await page.unroute(entry, skipShellMount); }
  await page.evaluate(src => {
    const frame = document.createElement('iframe');
    frame.title = 'Preview frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'display:block;border:0;width:390px;height:700px';
    frame.src = src;
    document.body.replaceChildren(frame);
  }, url);
  return page.frameLocator('iframe[title="Preview frame"]');
}
