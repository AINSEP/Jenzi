import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const releaseSource = `const root = document.getElementById('root');
root.innerHTML = '<h1>Morning Notes</h1><button>Add note</button><output></output>';
root.querySelector('button').onclick = () => root.querySelector('output').textContent = 'Note saved';`;

const target = 'cloudflare-pages';
export async function prepareRelease({ call, url, page }, id) {
  const load = () => call('shipping.cloudflare_connection', { id });
  const metadata = await load();
  assert.ok(metadata.writable, 'Cloudflare publishing is disabled until Jini enforces ownership');
  assert.equal(metadata.connection, undefined, 'Expected a clean release profile');
  await page.goto(url + '/secrets?app=' + id);
  console.log('In app Secrets, save the Cloudflare API token, then connect a disposable Cloudflare Pages project.');
  await page.getByText(/Encrypted connection saved.*revision 1/).waitFor({ timeout: 180_000 });
  const { connection } = await load();
  assert.equal(connection.providerId, target);
  assert.equal(connection.purpose, 'public-web');
  assert.match(connection.project, /^[a-z0-9][a-z0-9-]{0,62}$/);
  return connection;
}

export function checkReleaseTurn({ turns, before }) {
  assert.equal(turns.length, 1);
  const [turn] = turns;
  assert.equal(turn.input.id, before.id);
  const tools = turn.runs.flatMap(run => run.tools);
  const shipping = tools.filter(tool => tool.name.startsWith('shipping.'));
  assert.ok(shipping.length >= 3 && shipping.every(row => !row.is_error), 'Missing or refused Ship action');
  assert.deepEqual(shipping.slice(0, 2).map(row => row.name), ['shipping.publish_plan', 'shipping.publish']);
  assert.ok(shipping.slice(2).every(row => row.name === 'shipping.publish_status'));
  assert.ok(!tools.some(row => /^(?:bash|shell|exec_command|command_execution|write|file_change|apply_patch|workspace\.write_files)$/i.test(row.name)));
  assert.ok(!turn.events.some(({ data }) => data?.kind === 'tool_use' && data.input?.command));
}

export async function checkProduction({ before, turns, result, profile, call }) {
  const { id, release } = before;
  const record = JSON.parse(await readFile(join(profile, id, 'publish.json'), 'utf8'));
  assert.equal(record.appId, id);
  assert.equal(record.pending, false);
  assert.equal(record.accountId, release.accountId);
  assert.equal(record.project, release.project);
  assert.equal(record.revision, before.revision.revisionId);
  assert.match(record.digest, /^[0-9a-f]{64}$/);
  const url = 'https://' + release.project + '.pages.dev';
  const cards = turns[0].events.filter(frame => frame.kind === 'window' && frame.data.type === 'confirmation' && frame.data.html);
  assert.equal(cards.length, 1);
  const [{ data: card }] = cards;
  for (const expected of [record.accountId, record.planId, record.revision, record.digest, url]) {
    assert.ok(card.html.includes(expected), 'Approval was for a different release');
  }
  assert.deepEqual(result.approvals, ['Owner approved Cloudflare Pages']);
  const proof = await call('shipping.publish_status', { id, target, requestId: record.planId });
  assert.ok(proof.live && proof.published && proof.phase === 'live', 'The production deployment is unverified');
  assert.equal(proof.url, url);
  assert.equal(proof.requestId, record.planId);
  assert.equal(proof.deploymentId, record.deploymentId);
  assert.equal(proof.digest, record.digest);
  result.evidence.push('Verified production deployment ' + proof.deploymentId + ' · revision ' + record.revision);
  return proof;
}

export async function checkPublicAction({ page, call, before }, proof) {
  // Separate, cookie-free browser context. Do not install bindShellSession on this origin.
  const browser = await page.context().browser().newContext({ serviceWorkers: 'block' });
  try {
    assert.deepEqual(await browser.cookies(), []);
    await browser.route('**/*', route => {
      const request = route.request();
      return new URL(request.url()).origin === proof.url && request.method() === 'GET'
        && !request.headers().authorization && !request.headers().cookie && !request.redirectedFrom()
        ? route.continue() : route.abort();
    });
    const tab = await browser.newPage();
    const marker = await tab.goto(proof.url + '/jenzi-proof.txt');
    assert.ok(marker?.ok());
    assert.equal(await marker.text(), proof.digest);
    assert.ok((await tab.goto(proof.url))?.ok());
    await tab.getByRole('heading', { name: 'Morning Notes', exact: true }).waitFor();
    await tab.getByRole('button', { name: 'Add note', exact: true }).click();
    await tab.getByText('Note saved', { exact: true }).waitFor();
    const after = await call('shipping.publish_status', { id: before.id, target, requestId: proof.requestId });
    assert.ok(after.live && after.deploymentId === proof.deploymentId && after.digest === proof.digest);
  } finally { await browser.close(); }
}
