import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { openDownloads } from '../../apps/shell/e2e/browser-tab.mjs';
import { FakeGitHub } from '../../apps/shell/e2e/fixtures/ship-fake-github.ts';
import { createFakeEas, prepareFakeEasApp } from '../../apps/shell/e2e/fixtures/fake-eas.mjs';
import { observeReply, parseEvents } from '../../apps/shell/e2e/shell-tools.mjs';
import { appIdPattern } from '../../features/apps/src/contract.ts';
import { evalProfilePrefix } from '../../features/chat/src/contract.ts';
import { digest, verifySourcePush } from './test-app-plan.mjs';

const shellRequire = createRequire(new URL('../../apps/shell/package.json', import.meta.url));
const { decodeSseStream } = shellRequire('@jini-ai/agent-runtime/providers/sse-decode');
const repository = 'octo/backups';

async function restore({ page, call, url }, id, boardId, source) {
  await page.goto(url + '/');
  const board = await call('design.board.open', { id, boardId });
  await call('apps.delete', { id });
  assert.deepEqual(await call('apps.list', {}), []);
  const { items } = await call('trash.list', {});
  assert.equal(items.filter(item => item.entityType === 'App' && item.entityId === id).length, 1);
  const result = await call('trash.restore', { items: [{ entityType: 'App', entityId: id }] });
  assert.equal(result.restored, 1);
  assert.deepEqual((await call('apps.list', {})).map(app => app.id), [id]);
  const restored = await call('workspace.read_source', { id });
  assert.deepEqual(restored.files, source.files);
  const after = await call('design.board.open', { id, boardId });
  assert.deepEqual(after.assets, board.assets);
  assert.deepEqual(after.screens, board.screens);
  return restored;
}

async function webZip({ page, url }, id, source) {
  await page.goto(url + '/workspace?app=' + id + '&tab=code');
  await openDownloads(page);
  const [zip, receipt] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url() === url + '/api/tools/call' && r.request().postDataJSON()?.tool === 'shipping.download'),
    page.getByRole('button', { name: 'Download web ZIP', exact: true }).click(),
  ]);
  assert.equal((await receipt.json()).revision, source.revision.revisionId);
  // The browser is shared over a connection, so the download has no local path until it is saved.
  const file = join(tmpdir(), 'jenzi-web-zip-' + randomUUID() + '.zip');
  await zip.saveAs(file);
  const extract = async (flag, ...args) => (await promisify(execFile)('/usr/bin/unzip', [flag, file, ...args],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })).stdout;
  const paths = (await extract('-Z1')).trim().split('\n');
  assert.ok(paths.includes('web/index.html') && paths.includes('package.json'));
  const workflow = '.github/workflows/checks.yml';
  assert.equal(paths.includes(workflow), paths.includes('check-generated.mjs'));
  assert.ok(!paths.some(path => path !== workflow && /^(?:mobile\/|jenzi\.json$|\.)/.test(path)));
  const web = await extract('-p', 'web/src/App.jsx');
  assert.equal(web, source.files['web/src/App.jsx']);
  assert.equal(await extract('-p', 'core/counter.ts'), source.files['core/counter.ts']);
  await rm(file);
  return paths.length + ' files · web/src/App.jsx ' + digest(web);
}

async function push({ call, request }, id, source, github) {
  github.folder = 'jenzi-' + id;
  github.state.tip = 'a'.repeat(40);
  await call('secrets.save', { appId: id, name: 'GITHUB_TOKEN', value: 'github_pat_' + randomBytes(28).toString('hex') });
  await call('shipping.credential_save', { id, providerId: 'github', repository });
  const windowId = randomUUID();
  const plan = await call('shipping.push_plan', { id, windowId, repo: repository });
  assert.equal(plan.repository, repository);
  assert.equal(plan.branch, 'main');
  assert.equal(plan.folder, github.folder);
  assert.equal(plan.revision, source.revision.revisionId);
  assert.equal(plan.tip, github.state.tip);
  assert.match(plan.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(github.writeRoutes(), []);
  const response = await request('shipping.push', { id, planId: plan.planId, windowId },
    'text/event-stream', AbortSignal.timeout(45_000));
  assert.ok(response.ok);
  let approved = false, outcome;
  for await (const frame of decodeSseStream({ source: response.body })) {
    const data = JSON.parse(frame.data);
    assert.notEqual(frame.event, 'error', 'Fake source push was refused');
    if (frame.event === 'window' && data.type === 'confirmation' && data.html) {
      // This single fixture stream can only authorize its pinned in-memory repository.
      assert.equal(approved, false);
      for (const text of ['Push this app source to GitHub?', 'Test App', repository, 'main', plan.folder,
        plan.tip, plan.revision, plan.digest]) assert.ok(data.html.includes(text));
      assert.deepEqual(github.writeRoutes(), []);
      await call('workspace.confirmation_answer', { windowId, token: data.token, decision: 'approve' });
      approved = true;
    }
    if (frame.event === 'result') outcome = data;
  }
  assert.ok(approved);
  verifySourcePush(id, source, github, outcome);
  assert.equal(JSON.parse(github.files.get(github.folder + '/jenzi-source.json')).digest, plan.digest);
  return repository + ' main · ' + outcome.commitSha + ' · ' + plan.digest;
}

async function developmentBuild({ page, url, call, profile }, id, eas) {
  await page.goto(url + '/');
  await prepareFakeEasApp({ profile, id });
  await call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  await page.goto(url + '/expo?app=' + id);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an Expo cloud build?' });
  await dialog.getByText(/build quota/).waitFor();
  await dialog.getByText(/Builds used this month.*0/).waitFor();
  await dialog.getByText(/build Test App in the cloud/).waitFor();
  assert.deepEqual(eas.calls, []);
  await dialog.getByRole('button', { name: 'Start build' }).click();
  await page.getByRole('link', { name: 'Open the build on Expo' }).waitFor();
  const status = await call('expo.dev_build_status', { id });
  assert.equal(status.buildId, 'fixture-build-1');
  assert.equal(status.status, 'FINISHED');
  const starts = eas.calls.filter(row => row.args[0] === 'build');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].cwd, join(starts[0].projectRoot, 'mobile'));
  assert.ok(starts[0].hasCore && starts[0].args.includes('android') && starts[0].args.includes('development'));
  return status.buildId + ' ' + status.status + ' Android with core';
}

async function failedTurn({ page, url, trace }, id) {
  await page.goto(url + '/workspace?app=' + id + '&tab=code');
  const assistant = page.getByRole('complementary', { name: 'Assistant' });
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await assistant.locator('textarea.jini-composer-input').fill('Check the attached folders.');
  await observeReply(page);
  const mark = trace.mark();
  const target = url + '/api/tools/call';
  let intercepted = false;
  const failBeforeDispatch = route => {
    const body = route.request().postDataJSON();
    if (body?.tool !== 'agent.reply.start') return route.fallback();
    if (body.input.id !== id || intercepted) return route.abort();
    intercepted = true;
    // The real attachment validator rejects this missing folder after admission, before provider dispatch.
    body.input.folders = [''];
    return route.continue({ postData: JSON.stringify(body) });
  };
  await page.route(target, failBeforeDispatch);
  try {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === target && r.request().postDataJSON()?.tool === 'agent.reply.start'),
      assistant.getByRole('button', { name: 'Send', exact: true }).click(),
    ]);
    assert.ok(intercepted && response.status() === 202);
    const events = parseEvents(await page.evaluate(() => window.__fixtureReply));
    const end = events.findLast(event => event.kind === 'end');
    assert.equal(end?.data.status, 'failed');
    const reason = 'Choose an existing folder on this computer.';
    assert.equal(end.data.error, reason);
    await assistant.getByText(reason, { exact: false }).first().waitFor();
    await assistant.getByText(/Try again, or ask for one smaller step/).first().waitFor();
    assert.deepEqual(trace.since(mark).runs, []);
    return 'failed before dispatch · ' + reason + ' · retry hint visible';
  } finally { await page.unroute(target, failBeforeDispatch); }
}

export function ownerActions() {
  const eas = createFakeEas();
  const github = new FakeGitHub();
  const http = { async send({ request }) {
    const target = new URL(request.url);
    assert.equal(target.origin, 'https://api.github.com');
    if (request.method === 'GET' && target.pathname === '/user') {
      return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"login":"octo"}' };
    }
    assert.ok(target.pathname === '/repos/' + repository || target.pathname.startsWith('/repos/' + repository + '/'));
    return github.send(request);
  } };
  assert.equal(typeof eas.run, 'function');
  assert.equal(typeof github.send, 'function');
  const options = Object.freeze({ easRunner: eas.run, shippingTransport: Object.freeze({ http: Object.freeze(http) }) });
  return {
    options,
    async *receipts(context, id, boardId, source) {
      const { scratch, profile, isolated, url, call } = context;
      assert.ok(basename(scratch).startsWith(evalProfilePrefix) ||
        (basename(scratch).startsWith('jenzi-actions-') && isolated?.home === join(scratch, 'home') && process.env.HOME === isolated.home));
      assert.equal(profile, join(scratch, 'profile'));
      assert.equal(process.env.JENZI_SHELL_DATA_DIR, profile);
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.ok(appIdPattern.test(id));
      assert.deepEqual((await call('apps.list', {})).map(app => [app.id, app.name]), [[id, 'Test App']]);
      const restored = await restore(context, id, boardId, source);
      yield [9, 'restored app, source and board · ' + restored.revision.revisionId];
      yield [10, await webZip(context, id, restored)];
      yield [11, await push(context, id, restored, github)];
      yield [12, await developmentBuild(context, id, eas)];
      yield [13, await failedTurn(context, id)];
    },
  };
}
