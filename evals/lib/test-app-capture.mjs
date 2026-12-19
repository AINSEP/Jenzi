import assert from 'node:assert/strict';
import { digest } from './test-app-plan.mjs';

const colors = { Orchard: [34, 136, 85], Harvest: [255, 51, 0] };

// A Chromium screenshot stands in for the Electron capture IPC only. No page gets shell methods.
export async function installCapture(page, url, appId) {
  await page.exposeBinding('testAppCapture', async ({ frame }, request) => {
    const here = new URL(page.url());
    assert.ok(frame === page.mainFrame() && here.origin === url && here.pathname === '/workspace' && here.searchParams.get('app') === appId);
    if (!request.phone) {
      const clip = request.rect;
      const bounds = await page.locator('.preview-render iframe:visible').boundingBox();
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(clip[key] - bounds[key]) <= 1);
      return [...await page.screenshot({ clip, type: 'png' })];
    }
    assert.equal(request.id, appId);
    const context = await page.context().browser().newContext({
      viewport: { width: 390, height: 844 }, offline: true, serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', route => route.abort());
      const phone = await context.newPage();
      await phone.setContent(request.html);
      await phone.getByText('Harvest', { exact: true }).first().waitFor({ timeout: 10_000 });
      return [...await phone.screenshot({ type: 'png' })];
    } finally { await context.close(); }
  });
  await page.addInitScript(origin => {
    if (window !== window.top || location.origin !== origin || location.pathname !== '/workspace') return;
    window.jenziPreview = {
      current: async () => undefined, onClosed: () => () => {},
      capture: async rect => Uint8Array.from(await window.testAppCapture({ rect })),
      capturePhone: async (id, html) => Uint8Array.from(await window.testAppCapture({ id, html, phone: true })),
    };
  }, url);
}

async function verifyPalette(page, title, encoded) {
  const percentage = await page.evaluate(async ({ encoded, color }) => {
    const binary = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([binary], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, 40, 40);
    bitmap.close();
    const data = ctx.getImageData(0, 0, 40, 40).data;
    let matches = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (color.every((value, channel) => Math.abs(value - data[i + channel]) <= 5)) matches++;
    }
    return Math.round(matches / 16);
  }, { encoded, color: colors[title] });
  assert.ok(percentage > 35, title + ' did not render the planned background');
  return digest(Buffer.from(encoded, 'base64'));
}

export async function reviewScreens(page, url, id, board) {
  await page.goto(url + '/design?app=' + id + '&board=' + board.id);
  // The editor mounts cards in view. Fit the full scene after the toolbar and controller connect.
  const canvas = page.locator('.design-canvas');
  await canvas.getByTestId('toolbar-selection').waitFor();
  await canvas.getByRole('button', { name: 'Fit board', exact: true }).click();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.design-canvas');
    if (!canvas) return false;
    const bounds = canvas.getBoundingClientRect();
    return ['Orchard', 'Harvest'].every(title => {
      const rect = canvas.querySelector('.design-screen iframe[title="' + title + '"]')?.getBoundingClientRect();
      return rect?.width > 0 && rect.height > 0 && rect.left >= bounds.left && rect.right <= bounds.right
        && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
    });
  });
  const captures = [];
  for (const title of ['Orchard', 'Harvest']) {
    const screen = canvas.locator('.design-screen iframe[title="' + title + '"]');
    await screen.contentFrame().getByRole('heading', { name: title, exact: true }).waitFor();
    await screen.contentFrame().getByRole('button', { name: 'Add apple', exact: true }).waitFor();
    const png = await screen.screenshot({ type: 'png' });
    captures.push(await verifyPalette(page, title, png.toString('base64')));
  }
  return captures;
}

export async function checkStoredPicture({ call, page }, id, boardId, title) {
  const board = await call('design.board.open', { id, boardId });
  const images = board.assets.filter(asset => asset.name === title + ' proof');
  assert.equal(images.length, 1);
  const [asset] = images;
  if (title === 'Harvest') assert.deepEqual([asset.width, asset.height], [390, 844]);
  else assert.ok(asset.width > 150 && asset.height > 100);
  const { content } = await call('design.image.read', { id, boardId, assetId: asset.id });
  const png = content.find(item => item.type === 'image' && item.mimeType === 'image/png');
  assert.ok(png?.data);
  const hash = await verifyPalette(page, title, png.data);
  return [asset.id, hash, asset.width + '×' + asset.height].join(' ');
}
