import assert from 'node:assert/strict';

// The export still exists for build verification, but Jenzi Preview no longer embeds it.
export async function openExpoWebExport(page, shellOrigin, expoUrl) {
  assert.ok(expoUrl, 'Expected an Expo web export from the build');
  const host = new URL('/expo-export-test-host', shellOrigin).href;
  const src = expoUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  await page.unroute(host);
  await page.route(host, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><iframe title="Expo web export" src="${src}" sandbox="allow-scripts"
      referrerpolicy="no-referrer" style="display:block;border:0;width:390px;height:700px"></iframe>`,
  }));
  await page.goto(host, { waitUntil: 'domcontentloaded' });
  return page.frameLocator('iframe[title="Expo web export"]');
}
