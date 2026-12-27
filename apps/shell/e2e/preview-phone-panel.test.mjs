import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

test('Preview by kind: Web shows the page, Mobile the phone QR by itself, Both a Web | Phone switch, with no Expo web export', { timeout: 120_000 }, async (t) => {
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
      method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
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
  await bindShellSession(page.context(), shell);
  if (repoLocal) await page.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  page.setDefaultTimeout(20_000);
  const go = (path) => page.goto(shell.url + path, { waitUntil: 'commit' });

  // Keep this layout regression independent of Expo downloads, exports, and LAN listeners.
  await page.route('**/api/tools/call', (route) => {
    const { tool, input } = route.request().postDataJSON();
    if (tool !== 'workspace.preview') return route.fallback();
    // Spec web-mobile-both slice 1: Jenzi never exports the Expo app for the web. Mobile has no
    // web artifact at all; Both has only its real web face.
    return route.fulfill({ json: { artifact: input.id === linked
      ? { key: input.id, revision: 'fixture-preview-revision', webUrl: shell.url + '/fixture-web.html' } : null } });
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
      // A real start takes a minute or two while Metro compiles both bundles. phoneHold keeps the QR back until releasePhone().
      const held = window.phoneHold ? new Promise(resolve => { window.releasePhone = resolve; }) : Promise.resolve();
      window.phoneHold = false;
      return Promise.resolve(new Response(new ReadableStream({ async start(controller) {
        options.signal.addEventListener('abort', () => { try { controller.close(); } catch {} }, { once: true });
        await held;
        if (!options.signal.aborted) controller.enqueue(new TextEncoder().encode(JSON.stringify({ url }) + '\n'));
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
  // Both: a Web | Phone switch. Web shows the web page full width; Phone shows the QR by itself.
  async function assertBothPreview(surface) {
    const faces = surface.getByRole('tablist', { name: 'Preview face' });
    const webTab = faces.getByRole('tab', { name: 'Web', exact: true });
    const phoneTab = faces.getByRole('tab', { name: 'Phone', exact: true });
    await web.contentFrame().getByRole('heading', { name: 'Web app fixture' }).waitFor();
    assert.equal(await webTab.getAttribute('aria-selected'), 'true', 'Both opens on its Web face');
    assert.equal(await phone.count(), 0, 'The Web face shows no phone panel');
    await assertNoPhoneWebBox();
    const [surfaceBox, webBox] = await Promise.all([surface.boundingBox(), web.boundingBox()]);
    assert.ok(webBox.width >= surfaceBox.width - 24, 'The web preview must fill the available width');
    await phoneTab.click();
    await qr.waitFor().catch(async error => {
      const seen = { phoneTab: await phoneTab.getAttribute('aria-selected'), regions: await phone.count(),
        text: await phone.first().innerText().catch(() => ''), starts: await page.evaluate(() => window.phoneStarts ?? 0) };
      throw new Error(`The Phone face showed no QR: ${JSON.stringify(seen)}`, { cause: error });
    });
    assert.equal(await phone.getByRole('button', { name: 'Show phone preview' }).count(), 0, 'The Phone face starts the QR by itself');
    await phone.getByText(/Use the same Wi-Fi/).waitFor();
    assert.equal(await web.count(), 0, 'The Phone face hides the web page');
    await webTab.click();
    await web.contentFrame().getByRole('heading', { name: 'Web app fixture' }).waitFor();
    assert.equal(await phone.count(), 0);
  }
  async function openWorkspace(id, title) {
    await go('/workspace?app=' + id);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Preview', exact: true }).click();
  }

  await openWorkspace(linked, 'Fieldnotes Preview');
  await assertBothPreview(page.getByRole('tabpanel', { name: 'Preview', exact: true }));
  assert.equal(await page.getByRole('link', { name: oldTitle, exact: true, includeHidden: true }).count(), 0);
  await go('/live-preview?app=' + linked);
  await assertBothPreview(page.getByRole('main'));

  // Owner 12-10: an Expo app's phone panel shows the QR by itself, with no "Show phone preview" click.
  await openWorkspace(expo, 'Expo Only');
  const show = phone.getByRole('button', { name: 'Show phone preview', exact: true });
  await qr.waitFor();
  assert.equal(await show.count(), 0, 'The QR starts without a Show click');
  await phone.getByText(/Use the same Wi-Fi/).waitFor();
  // Spec: the QR appears only after the bundle check, and Jenzi says "bundle checked", never "tested on a device".
  await phone.getByText(/Checked: the app builds/).waitFor();
  assert.doesNotMatch(await phone.innerText(), /tested on a (?:device|phone)/i);
  for (const store of ['App Store', 'Google Play']) await phone.getByRole('link', { name: store, exact: true }).waitFor();
  await assertNoPhoneWebBox();
  const startsBeforeStop = await page.evaluate(() => window.phoneStarts);
  await phone.getByRole('button', { name: 'Stop phone preview' }).click();
  await show.waitFor();
  await qr.waitFor({ state: 'hidden' });
  // CI 48702327239: an explicit Stop was undone by the auto-start. Leaving the Preview tab and coming back
  // remounts the panel; Stop must still hold until the owner clicks Show.
  const workbench = page.getByRole('tablist', { name: 'Workbench views' });
  await workbench.getByRole('tab', { name: 'Code', exact: true }).click();
  await workbench.getByRole('tab', { name: 'Preview', exact: true }).click();
  await show.waitFor();
  await page.waitForTimeout(1500); // the auto-start would have fired by now
  assert.equal(await page.evaluate(() => window.phoneStarts), startsBeforeStop, 'Stop keeps the phone preview off');
  assert.equal(await qr.count(), 0, 'Stop keeps the QR hidden after the panel comes back');
  assert.equal(await page.getByRole('tablist', { name: 'Preview face' }).count(), 0, 'Mobile has no Web | Phone switch');
  assert.equal(await web.count(), 0, 'Mobile shows no web page');

  // Owner 12-10: the app menu's "Expo" row (once "Expo preview") opens the Expo page for that app.
  const sidebar = page.getByRole('navigation', { name: 'Jenzi navigation' });
  assert.equal(await sidebar.getByRole('link', { name: 'Expo preview', exact: true }).count(), 0);
  await sidebar.getByRole('link', { name: 'Expo', exact: true }).click();
  await page.waitForURL(shell.url + '/expo?app=expo-only');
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
  await page.getByText(/Install Expo Go first/).waitFor();
  const link = phone.getByText(/^Phone link:/);
  await qr.waitFor();
  assert.equal(await link.innerText(), 'Phone link: ready to scan', 'The Expo page starts the phone preview by itself');
  await assertNoPhoneWebBox();
  assert.equal(await web.count(), 0, 'The Expo page shows no web preview');
  await phone.getByRole('button', { name: 'Stop phone preview' }).click();
  await qr.waitFor({ state: 'hidden' });
  assert.equal(await link.innerText(), 'Phone link: off');
  await checkExpoTools(page);
  assert.equal(await link.innerText(), 'Phone link: off', 'Returning from build instructions must respect Stop');

  // Codex verify (slice 1): an agent landing (Preview with phone=1) opens the Phone face but never starts
  // sharing on the Wi-Fi network. The owner clicks Start.
  for (const [id, title] of [[linked, 'Fieldnotes Preview'], [expo, 'Expo Only']]) {
    await go(`/workspace?app=${id}&tab=preview&phone=1`);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    const start = phone.getByRole('button', { name: 'Start phone preview', exact: true });
    await start.waitFor();
    if (id === linked) {
      const phoneFace = page.getByRole('tablist', { name: 'Preview face' }).getByRole('tab', { name: 'Phone', exact: true });
      assert.equal(await phoneFace.getAttribute('aria-selected'), 'true', 'An agent landing opens Both on its Phone face');
    }
    await page.waitForTimeout(1500); // the auto-start would have fired by now
    assert.equal(await page.evaluate(() => window.phoneStarts ?? 0), 0, `${title}: an agent landing must not start the phone preview`);
    assert.equal(await qr.count(), 0);
    // Owner 12-14: the compile takes minutes, and the button looked dead. The click must show progress at once and keep it until the QR.
    await page.evaluate(() => { window.phoneHold = true; });
    await start.click();
    await phone.getByRole('status').filter({ hasText: 'Starting… building the app for Android and iPhone' }).waitFor();
    await phone.getByRole('button', { name: 'Cancel starting', exact: true }).waitFor();
    assert.equal(await phone.getByText('The QR code appears here when the phone app is built').count(), 0, 'The idle hint must give way to the progress state');
    assert.equal(await qr.count(), 0);
    await page.evaluate(() => window.releasePhone());
    await qr.waitFor();
    assert.equal(await phone.getByText('Starting… building the app for Android and iPhone').count(), 0, 'The progress state must end when the QR shows');
    await phone.getByRole('button', { name: 'Stop phone preview' }).click();
    await qr.waitFor({ state: 'hidden' });
  }

  // A web-only app has no Expo part, and the page says so instead of showing a phone panel.
  await go('/expo?app=' + webOnly);
  await page.getByText('Web Only is a web app, so it has no Expo part to open on a phone.').waitFor();
  assert.equal(await phone.count(), 0);

  // Web: the page only, with no switch and no phone panel.
  await openWorkspace(webOnly, 'Web Only');
  await page.getByRole('tabpanel', { name: 'Preview', exact: true }).getByText('Build an app to see a preview.').waitFor();
  assert.equal(await page.getByRole('tablist', { name: 'Preview face' }).count(), 0);
  assert.equal(await phone.count(), 0);
});

async function checkExpoTools(page) {
  const tabs = page.getByRole('tablist', { name: 'Expo tools' });
  const names = ['Account', 'Development builds', 'Test builds', 'Store release', 'Updates', 'Notifications'];
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), names);
  const choose = async name => {
    const tab = tabs.getByRole('tab', { name, exact: true });
    await tab.click();
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    const panel = page.getByRole('tabpanel', { name, exact: true });
    await panel.waitFor();
    return panel;
  };
  const account = page.getByRole('tabpanel', { name: 'Account' });
  assert.equal(await account.getByRole('link', { name: 'Sign in to Expo' }).getAttribute('href'), 'https://expo.dev/login');
  assert.equal(await account.getByRole('link', { name: 'Create an Expo account' }).getAttribute('href'), 'https://expo.dev/signup');
  assert.equal(await account.locator('input[type=password]').count(), 0);
  const starts = await page.evaluate(() => window.phoneStarts);
  const development = await choose('Development builds');
  await development.getByText(/expo-dev-client/).first().waitFor();
  await development.getByText('eas build --platform android --profile development', { exact: true }).waitFor();
  const file = development.getByLabel('Check your existing eas.json locally');
  await file.setInputFiles({ name: 'eas.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    build: { development: { distribution: 'internal', developmentClient: true, env: { MARKER: 'PRIVATE_FILE_CONTENT' } } },
  })) });
  await development.getByText(/Android packaging fields match/).waitFor();
  // A file input that keeps its value does not fire again when the same, now edited, file is picked.
  assert.equal(await file.inputValue(), '', 'The picker still holds the file, so picking it again would do nothing');
  assert.doesNotMatch(await development.innerText(), /PRIVATE_FILE_CONTENT/);
  const [sample] = await Promise.all([page.waitForEvent('download'),
    development.getByRole('link', { name: 'Download sample eas.json' }).click()]);
  assert.equal(sample.suggestedFilename(), 'eas.json');
  const { build } = JSON.parse(await readFile(await sample.path(), 'utf8'));
  assert.deepEqual(build.development, { developmentClient: true, distribution: 'internal', android: { buildType: 'apk' } });
  const preview = await choose('Test builds');
  assert.equal(build.preview.distribution, 'internal');
  await preview.getByText('eas build --platform android --profile preview', { exact: true }).waitFor();
  const store = await choose('Store release');
  assert.equal(build.production.android.buildType, 'app-bundle');
  await store.getByText('eas build --platform android --profile production', { exact: true }).waitFor();
  assert.equal(await store.getByRole('link', { name: 'Open the store rehearsal in Secrets' }).count(), 0);
  const updates = await choose('Updates');
  await updates.getByText(/Native changes need a new build/).waitFor();
  const notifications = await choose('Notifications');
  await notifications.getByText(/FCM credentials/).waitFor();
  await notifications.getByRole('heading', { name: 'Saved settings for Expo Only' }).waitFor();
  const replies = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool?.startsWith('agent.reply')) replies.push(request);
  });
  await notifications.getByRole('button', { name: 'Draft a review in chat' }).click();
  const draft = page.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input');
  await draft.waitFor();
  await page.waitForFunction(() => document.querySelector('textarea.jini-composer-input')?.value?.includes('Android push notification setup'));
  assert.match(await draft.inputValue(), /expo-dev-client/);
  assert.doesNotMatch(await draft.inputValue(), /PRIVATE_FILE_CONTENT/);
  assert.equal(replies.length, 0);
  await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await choose('Account');
  assert.equal(await page.evaluate(() => window.phoneStarts), starts);
}
