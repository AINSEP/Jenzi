import assert from 'node:assert/strict';
import { expoDependencies } from '../../apps/shell/server/starter.ts';

// A detached frame, a service worker or another app must never supply a receipt.
function ownerOperation(reply, page, url) {
  if (page.isClosed() || reply.url() !== url + '/api/tools/call') return;
  const request = reply.request();
  if (request.method() !== 'POST' || request.serviceWorker() || request.isNavigationRequest()) return;
  try {
    if (request.frame() === page.mainFrame()) return request.postDataJSON();
  } catch { /* The request lost its frame or did not carry a JSON operation. */ }
}

/** Handle only the current app's owner-shell SDK card, once the Phone face is open. */
export async function approvePhoneSdk({ page, result, id, url }) {
  const here = new URL(page.url());
  assert.equal(here.origin, url);
  assert.equal(here.searchParams.get('app'), id);
  const setup = page.locator('.expo-download-approval');
  const iframe = setup.locator('iframe[title="Expo download approval"]');
  // Linked Web may have rendered this in closed details, or replaced the frame on a tab change.
  await iframe.or(setup.getByRole('alert')).first().waitFor({ timeout: 30_000 });
  assert.ok(await iframe.isVisible(), 'Expo SDK offer failed before the owner could confirm it');
  const card = iframe.contentFrame();
  await card.getByText('Expo SDK ' + expoDependencies.expo, { exact: true }).waitFor();
  await card.getByText('https://registry.npmjs.org/', { exact: true }).waitFor();
  result.evidence.push('Expo SDK · owner card visible');
  const [response] = await Promise.all([
    page.waitForResponse(reply => {
      const payload = ownerOperation(reply, page, url);
      return payload?.tool === 'workspace.expo_answer' && payload.input?.id === id && payload.input.decision === 'download';
    }, { timeout: 105_000 }),
    card.getByRole('button', { name: 'Download once', exact: true }).click({ timeout: 10_000 }),
  ]);
  result.evidence.push('Expo SDK · workspace.expo_answer HTTP ' + response.status());
  assert.equal(response.status(), 200, 'The owner-confirmed Expo SDK install failed');
  result.approvals.push('Download once');
  result.sdkApprovedFor = id;
  await setup.waitFor({ state: 'hidden', timeout: 20_000 });
}

/** The SDK card may never mount. Keep bounded HTTP stage evidence even on that path. */
export function observePhoneSetup({ page, result, url }) {
  const stages = new Set(['workspace.preview', 'workspace.expo_offer', 'workspace.phone_preview']);
  const recorded = new Set();
  page.on('response', reply => {
    const payload = ownerOperation(reply, page, url);
    if (!stages.has(payload?.tool)) return;
    const line = payload.tool + ' HTTP ' + reply.status();
    if (recorded.size < 12 && !recorded.has(line)) {
      recorded.add(line);
      result.evidence.push(line);
    }
  });
}
