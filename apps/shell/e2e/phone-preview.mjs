import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { redactSecrets } from '@jini-ai/core/redaction';

const phoneAlertPatterns = [
  { name: 'phone_url', regex: /\b(?:exp|https?):\/\/\S+/gi },
  { name: 'phone_token', regex: /\b(?:sk|pk|api|key|token)[-_]?[A-Za-z0-9]{8,}\b/gi },
];

// jini-first: glue — bound the phone panel's diagnostics and mask preview URLs.
export function sanitizePhoneDiagnostic(text, max = 400) {
  const input = String(text ?? '').slice(0, 4000);
  return redactSecrets({ input }, { extraPatterns: phoneAlertPatterns })
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

async function within(ms, work) {
  const done = new AbortController();
  try {
    return await Promise.race([work, sleep(ms, undefined, { signal: done.signal })
      .then(() => { throw new Error('No answer within ' + ms / 1000 + ' s'); })]);
  } finally { done.abort(); }
}

// jini-first: glue — what a failed QR wait leaves for CI to upload, before the test deletes its profile.
export async function savePhoneFailure({ page, dir, sections }, limitMs = 60_000) {
  await mkdir(dir, { recursive: true });
  await within(limitMs, page.screenshot({ path: join(dir, 'phone-qr-failure.png') })).catch(() => {});
  const text = [];
  for (const [title, read] of Object.entries(sections)) {
    const found = await within(limitMs, Promise.resolve().then(read)).catch(error => 'Could not read: ' + error.message);
    // The repository is public, so its CI artifacts are too. Keep the newest lines of each part.
    text.push('## ' + title, redactSecrets({ input: String(found).slice(-20_000) }, { extraPatterns: phoneAlertPatterns }), '');
  }
  await writeFile(join(dir, 'phone-qr-failure.log'), text.join('\n'));
}

export const nativeHeaders = (platform) => ({
  'expo-platform': platform, 'expo-protocol-version': '0', accept: 'application/expo+json, application/json',
});

export function assertQrPort(qr) {
  const range = process.env.JENZI_PORT_RANGE ?? '5410-5419';
  const [first, last] = range.split('-').map(Number);
  const port = Number(qr.port);
  assert.ok(port >= first && port <= last, `QR port ${port} is outside Jenzi range ${range}`);
}

export async function readQr(page, timeout = 65_000) {
  const canvas = page.getByRole('img', { name: 'Phone preview QR code' });
  const failure = page.getByRole('region', { name: 'Real phone preview' }).getByRole('alert');
  // A panel can retain an alert from an earlier Start/Restart. Only new alert
  // text fails this wait; an old one is reported if the QR itself times out.
  const previous = await failure.allInnerTexts().catch(() => []);
  const counts = previous.reduce((m, t) => (m[t] = (m[t] ?? 0) + 1, m), {});
  let watching = true;
  const currentFailure = (async () => {
    while (watching) {
      const texts = await failure.allInnerTexts().catch(() => []);
      const appeared = texts.find(text => texts.filter(x => x === text).length > (counts[text] ?? 0));
      if (appeared) throw new Error('PHONE_QR_ALERT: ' + sanitizePhoneDiagnostic(appeared));
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  })();
  try {
    await Promise.race([canvas.waitFor({ timeout }), currentFailure]).catch(error => {
      if (error.message.startsWith('PHONE_QR_ALERT:')) throw error;
      const retained = sanitizePhoneDiagnostic(previous.join(' '));
      const detail = retained ? ' · alert (pre-existing): ' + retained : '';
      throw new Error('PHONE_QR_WAIT: ' + sanitizePhoneDiagnostic(error.message, 240) + detail);
    });
  } finally { watching = false; }
  const { width, height, data } = await canvas.evaluate((node) => ({
    width: node.width, height: node.height, data: Array.from(node.getContext('2d').getImageData(0, 0, node.width, node.height).data),
  }));
  const { default: decode } = await import('jsqr');
  const decoded = decode(Uint8ClampedArray.from(data), width, height);
  assert.ok(decoded?.data, 'The rendered pixels must decode as a QR code');
  return new URL(decoded.data);
}

/** Metro's own http URL at the QR's host and port. Expo Go builds every dev-server URL this way. */
export const metro = (qr, path = '/') => new URL(path, 'http://' + qr.host);

export function assertPlainExpoUrl(qr) {
  assert.equal(qr.protocol, 'exp:');
  assert.equal(qr.href, 'exp://' + qr.host, 'The QR is the plain exp://<lan-ip>:<port> that `expo start --lan` shows');
}

export async function openManifest(qr, platform) {
  const manifestUrl = metro(qr);
  const response = await fetch(manifestUrl, { headers: nativeHeaders(platform) });
  assert.equal(response.status, 200, await response.clone().text());
  const manifest = await response.json();
  assert.match(manifest.extra.expoClient.sdkVersion, /^58\./);
  assert.equal(manifest.extra.expoGo.username, undefined, 'No local Expo account is used');
  assert.ok(URL.canParse(manifest.launchAsset.url), 'launchAsset.url must be absolute: ' + manifest.launchAsset.url);
  const bundleUrl = new URL(manifest.launchAsset.url);
  assert.equal(bundleUrl.origin, manifestUrl.origin, 'Expo must advertise the LAN bundle at the QR host, not loopback');
  return { manifestUrl, bundleUrl };
}
