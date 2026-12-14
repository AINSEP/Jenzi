import assert from 'node:assert/strict';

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
      if (appeared) assert.fail(appeared);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  })();
  try {
    await Promise.race([canvas.waitFor({ timeout }), currentFailure]).catch(error => {
      if (previous.length && /Timeout .* exceeded/.test(error.message)) {
        error.message += ' · alert (pre-existing): ' + previous.join(' ');
      }
      throw error;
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
