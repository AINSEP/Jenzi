import assert from 'node:assert/strict';

// The export still exists for build verification, but Jenzi Preview no longer embeds it.
export async function openExpoWebExport(page, shellOrigin, expoUrl) {
  assert.ok(expoUrl, 'Expected an Expo web export from the build');
  const host = new URL('/expo-export-test-host', shellOrigin).href;
  const entry = new URL('/src/app/main.tsx', shellOrigin).href;
  const skipShellMount = route => route.fulfill({ contentType: 'text/javascript', body: '' });
  // Use the real loopback document. A fulfilled navigation has no network
  // address space in Chrome and cannot load the separate local export origin.
  await page.route(entry, skipShellMount);
  try { await page.goto(host, { waitUntil: 'domcontentloaded' }); }
  finally { await page.unroute(entry, skipShellMount); }
  await page.evaluate(src => {
    const frame = document.createElement('iframe');
    frame.title = 'Expo web export';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'display:block;border:0;width:390px;height:700px';
    frame.src = src;
    document.body.replaceChildren(frame);
  }, expoUrl);
  return page.frameLocator('iframe[title="Expo web export"]');
}
