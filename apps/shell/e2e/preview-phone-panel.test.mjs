import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

test('Preview uses full-width React and the real phone QR, and the app’s Expo row opens a page with its QR, with no Expo web box', { timeout: 60_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-phone-panel-'));
  const repoLocal = process.env.JENZI_E2E_REPO_LOCAL === '1';
  const isolated = repoLocal ? await sandboxShell(data) : undefined;
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        isolated?.restore();
        await unseal(data);
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const createApp = async (name, platform) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { origin: shell.url, 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'apps.create', input: { name, platform } }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).id;
  };
  const linked = await createApp('Fieldnotes Preview', 'linked');
  const expo = await createApp('Expo Only', 'expo');
  const webOnly = await createApp('Web Only', 'react');
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  if (repoLocal) await page.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  page.setDefaultTimeout(20_000);
  const go = (path) => page.goto(shell.url + path, { waitUntil: 'commit' });

  // Keep this layout regression independent of Expo downloads, exports, and LAN listeners.
  await page.route('**/api/tools/call', (route) => {
    const { tool, input } = route.request().postDataJSON();
    if (tool !== 'workspace.preview') return route.fallback();
    return route.fulfill({ json: { artifact: {
      key: input.id, revision: 'fixture-preview-revision', expoUrl: shell.url + '/fixture-expo.html',
      ...(input.id === linked ? { webUrl: shell.url + '/fixture-web.html' } : {}),
    } } });
  });
  await page.route('**/fixture-*.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: route.request().url().endsWith('/fixture-web.html') ? '<h1>Web app fixture</h1>' : '<h1>Expo web fixture</h1>',
  }));
  await page.addInitScript((url) => {
    const fetch = window.fetch.bind(window);
    window.fetch = (target, options) => {
      if (target !== '/api/tools/call' || !options?.body || JSON.parse(options.body).tool !== 'workspace.phone_preview') {
        return fetch(target, options);
      }
      window.phoneStarts = (window.phoneStarts ?? 0) + 1;
      return Promise.resolve(new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ url }) + '\n'));
        options.signal.addEventListener('abort', () => controller.close(), { once: true });
      } })));
    };
  }, 'exp://192.0.2.10:5418');

  const web = page.locator('iframe[title="React web preview"]');
  const phone = page.getByRole('region', { name: 'Real phone preview' });
  const qr = phone.getByRole('img', { name: 'Phone preview QR code' });
  const oldTitle = 'React Native / Expo preview';
  async function assertNoPhoneWebBox() {
    assert.equal(await page.locator('iframe[src$="/fixture-expo.html"]').count(), 0,
      'Preview must not embed the phone-sized Expo web export');
  }
  async function assertLinkedPreview(surface) {
    await web.contentFrame().getByRole('heading', { name: 'Web app fixture' }).waitFor();
    await assertNoPhoneWebBox();
    await phone.getByRole('button', { name: 'Open on a real phone' }).click();
    await qr.waitFor();
    await phone.getByText(/Use the same Wi-Fi/).waitFor();
    const [surfaceBox, webBox, phoneBox] = await Promise.all([surface.boundingBox(), web.boundingBox(), phone.boundingBox()]);
    assert.ok(webBox.width >= surfaceBox.width - 24, 'React preview must fill the available width');
    assert.ok(phoneBox.y + phoneBox.height <= webBox.y, 'The phone QR panel belongs above the web app');
  }
  async function openWorkspace(id, title) {
    await go('/workspace?app=' + id);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Preview', exact: true }).click();
  }

  await openWorkspace(linked, 'Fieldnotes Preview');
  await assertLinkedPreview(page.getByRole('tabpanel', { name: 'Preview', exact: true }));
  assert.equal(await page.getByRole('link', { name: oldTitle, exact: true, includeHidden: true }).count(), 0);
  await go('/live-preview?app=' + linked);
  await assertLinkedPreview(page.getByRole('main'));

  // Owner 12-10: an Expo app's phone panel shows the QR by itself, with no "Show phone preview" click.
  await openWorkspace(expo, 'Expo Only');
  const show = phone.getByRole('button', { name: 'Show phone preview', exact: true });
  await qr.waitFor();
  assert.equal(await show.count(), 0, 'The QR starts without a Show click');
  await phone.getByText(/Use the same Wi-Fi/).waitFor();
  for (const store of ['App Store', 'Google Play']) await phone.getByRole('link', { name: store, exact: true }).waitFor();
  await assertNoPhoneWebBox();
  await phone.getByRole('button', { name: 'Stop phone preview' }).click();
  await show.waitFor();
  await qr.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.phoneStarts), 1, 'Stop keeps the phone preview off');

  // Owner 12-10: the app menu's "Expo" row (once "Expo preview") opens the Expo page for that app.
  const sidebar = page.getByRole('navigation', { name: 'Jenzi navigation' });
  assert.equal(await sidebar.getByRole('link', { name: 'Expo preview', exact: true }).count(), 0);
  await sidebar.getByRole('link', { name: 'Expo', exact: true }).click();
  await page.waitForURL(shell.url + '/expo?app=' + expo);
  await page.getByRole('heading', { name: 'Expo', exact: true, level: 1 }).waitFor();
  // Owner 12-10: a beginner can ask what Expo is, and the shared modal answers in plain words.
  await page.getByRole('button', { name: 'What is Expo?', exact: true }).click();
  const about = page.getByRole('dialog', { name: 'What is Expo?' });
  await about.waitFor();
  for (const line of [
    'Expo lets you build a real iPhone and Android app with React.',
    'Expo Go is a free phone app. It opens your app on your phone while you build it.',
    'An Expo account is optional for Android. You need one for iPhone, and to publish to the App Store or Google Play.',
  ]) await about.getByText(line, { exact: true }).waitFor();
  await about.getByRole('button', { name: 'Close', exact: true }).click();
  await about.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('heading', { name: oldTitle, exact: true }).count(), 0);
  await page.getByText('Expo Only', { exact: true }).first().waitFor();
  await page.getByText(/Install Expo Go on your phone/).waitFor();
  const link = phone.getByText(/^Phone link:/);
  await qr.waitFor();
  assert.equal(await link.innerText(), 'Phone link: ready to scan', 'The Expo page starts the phone preview by itself');
  await assertNoPhoneWebBox();
  assert.equal(await web.count(), 0, 'The Expo page shows no web preview');
  await phone.getByRole('button', { name: 'Stop phone preview' }).click();
  await qr.waitFor({ state: 'hidden' });
  assert.equal(await link.innerText(), 'Phone link: off');

  // A web-only app has no Expo part, and the page says so instead of showing a phone panel.
  await go('/expo?app=' + webOnly);
  await page.getByText('Web Only is a web app, so it has no Expo part to open on a phone.').waitFor();
  assert.equal(await phone.count(), 0);
});
