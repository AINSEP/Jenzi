import assert from 'node:assert/strict';
// Load the shared browser at file level: the fixture below is imported inside a test, and a teardown
// registered from there would close Chromium before the later tests.
import './browser.mjs';
import { followAppLink } from './fixtures/app-link.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPortPlan } from '../server/port-plan.ts';
import { FakeGitHub } from './fixtures/ship-fake-github.ts';
import { clickRepair, repairAction, scriptReactRepair } from './fixtures/preview-repair.mjs';
import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';

const repo = 'octo/backups';
const range = '5700-5709';
const scratch = fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/cross-page-evals/', import.meta.url));
const confirmationFrame = '[data-agent-element="chat-transcript"] iframe[title="Confirm action"]';
const tools = (toolId, input = {}, read = false) => ({ toolId, input, read });
const context = tools('shell.page_context', {}, true);
const open = input => tools('apps.open', input);
const designRoute = (app, board, screen) => '/design?' + new URLSearchParams({ app, ...(board && { board }), ...(screen && { screen }) });
const sourcePath = 'web/src/main.jsx';
const source = label => "import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>" + label + '</h1>);';
const confirmation = events => events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html);
const activeCard = page => approvalCard(page).or(page.locator(confirmationFrame));
const noProvider = () => assert.fail('Cross-page evals must never call a real provider');
const fixtureModel = 'claude-sonnet-fixture';
const wait = { timeout: 30_000 };

async function journey(t, github) {
  const scratchRoot = resolve(process.env.JENZI_TEST_SCRATCH_ROOT ?? scratch);
  const path = relative(scratch, scratchRoot);
  assert.ok(path !== '..' && !path.startsWith('../'), 'Use only the cross-page eval scratch root');
  await mkdir(scratchRoot, { recursive: true });
  assert.equal(await realpath(scratchRoot), scratchRoot, 'Do not follow scratch redirects');
  const checkout = join(scratchRoot, 'design-fixture-checkout');
  await mkdir(checkout, { recursive: true });
  const previous = process.env.JENZI_E2E_REPO_LOCAL;
  process.env.JENZI_E2E_REPO_LOCAL = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.JENZI_E2E_REPO_LOCAL;
    else process.env.JENZI_E2E_REPO_LOCAL = previous;
  });
  // Same scratch checkout rebase as the Design gate. Keep the storage fence active,
  // but separate the fixture checkout from the intentionally repo-local profile.
  const slice = new URL('../server/composition/slices/trash.ts', import.meta.url).href;
  const token = "fileURLToPath(new URL('../../../../../', import.meta.url))";
  const hook = registerHooks({
    load(url, ctx, next) {
      const result = next(url, ctx);
      if (url !== slice) return result;
      const code = String(result.source);
      assert.ok(code.includes(token), 'The Design checkout fixture binding changed');
      return { ...result, source: code.replace(token, JSON.stringify(checkout)) };
    },
  });
  let actionFixture, toolOutput;
  try { ({ actionFixture, toolOutput } = await import('./action-fixture.mjs')); }
  finally { hook.deregister(); }
  const port = Number(process.env.JENZI_PORT ?? 5700);
  assert.ok(!process.env.JENZI_PORT_RANGE || process.env.JENZI_PORT_RANGE === range);
  const fx = await actionFixture(t, {
    scratchRoot, sandbox: true, selectFixtureModel: fixtureModel, executionReadyTimeoutMs: 90_000,
    shellOptions: {
      portPlan: createPortPlan(port, range), folderPicker: { available: false, pick: async () => null },
      providerAdapters: { anthropic: noProvider, openai: noProvider, azure: noProvider, google: noProvider },
      skillFetch: noProvider,
      shippingTransport: { http: { async send({ request }) {
        assert.ok(github, 'The Secrets journey has no GitHub transport');
        const url = new URL(request.url);
        assert.equal(url.origin, 'https://api.github.com');
        if (request.method === 'GET' && url.pathname === '/user') {
          // Same credential verification response as shipping.test.mjs.
          github.calls.push(request);
          return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: '{"login":"octo"}' };
        }
        assert.ok(url.pathname === '/repos/' + repo || url.pathname.startsWith('/repos/' + repo + '/'));
        assert.ok(!url.pathname.includes('/pages'), 'Source push only, never GitHub Pages');
        return github.send(request);
      } } },
    },
  });

  async function windows(callerRoute, observerRoute) {
    const caller = await fx.page(callerRoute, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    const observer = await fx.page(observerRoute, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await observer.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await observer.getByRole('complementary', { name: 'Assistant' }).waitFor(wait);
    const replies = [];
    const answers = [];
    caller.on('request', request => {
      if (request.method() !== 'POST' || request.url() !== fx.url + '/api/tools/call') return;
      const { tool, input } = request.postDataJSON() ?? {};
      // Composer turns are durable; Preview Repair still launches on the legacy stream.
      if (tool === 'agent.reply.start' || tool === 'agent.reply') replies.push(input);
      if (tool === 'workspace.confirmation_answer') answers.push(input);
    });
    const noObserverApproval = async () => {
      assert.equal(observer.url(), fx.url + observerRoute, 'Agent actions must not navigate the observer');
      assert.equal(await activeCard(observer).count(), 0, 'An observer outside the app must not see its approvals');
      assert.equal(await observer.locator('iframe[title="Confirm action"]').count(), 0);
      assert.equal(await observer.getByRole('dialog', { name: 'Confirm action' }).count(), 0);
    };
    let launches = 0;
    let windowId;
    async function turn(message, expectedContext, orderedTools, destination, review) {
      assert.equal(caller.url(), fx.url + expectedContext.route);
      const steps = [context, ...orderedTools];
      const pending = fx.send(caller, steps, message);
      void pending.catch(() => {});
      let answer;
      if (review) {
        const element = activeCard(caller);
        await element.waitFor(wait);
        assert.equal(await element.count(), 1);
        assert.equal(await caller.getByRole('dialog', { name: 'Confirm action' }).count(), 0);
        await noObserverApproval();
        const srcdoc = await element.getAttribute('srcdoc');
        const token = srcdoc ? /"token":"([\da-f-]{36})"/.exec(srcdoc)?.[1] : (await element.getAttribute('data-card-id'))?.replace(/^danger-/, '');
        assert.match(token, /^[\da-f-]{36}$/, 'The rendered approval has a real one-use token');
        const card = srcdoc ? element.contentFrame() : element;
        await review.check(card, srcdoc ?? await element.innerHTML());
        const answersBefore = answers.length;
        if (srcdoc) await card.getByRole('button', { name: review.button, exact: true }).click(wait);
        else await answerApproval(caller, review.button);
        answer = { token, answersBefore, decision: review.button === 'Deny' ? 'deny' : 'approve' };
      }
      const { results, events } = await pending;
      const request = replies.at(-1);
      assert.equal(replies.length, ++launches, 'One real dock submission per turn');
      assert.ok(request?.windowId, 'The turn must be tied to a browser window');
      windowId ??= request.windowId;
      assert.equal(request.windowId, windowId, 'All turns stay in the same caller window');
      assert.equal(request.id, expectedContext.appId);
      const log = await fx.log();
      const cli = log.filter(row => Array.isArray(row.args));
      assert.equal(cli.length, launches, 'One local scripted launch per dock submission');
      assert.equal(cli.at(-1).args[cli.at(-1).args.indexOf('--model') + 1], fixtureModel);
      assert.deepEqual(log.filter(row => row.fixtureError), []);
      // actionFixture.send checks exact MCP tool IDs and inputs from the launch log.
      const output = toolOutput(results[0], context.toolId);
      assert.deepEqual(output, expectedContext);
      const landing = destination?.(results);
      const navigation = events.filter(({ kind, data }) => kind === 'window' && ['navigate', 'history'].includes(data.type));
      const link = landing && orderedTools.some(step => step.toolId === 'apps.open');
      assert.deepEqual(navigation.map(({ data }) => data), landing && !link ? [{ type: 'navigate', route: landing, actor: 'agent', originAppId: expectedContext.appId ?? null }] : []);
      if (link) {
        await followAppLink(caller, events, fx.url + expectedContext.route, landing);
      } else if (landing) {
        assert.deepEqual(events.at(-2), navigation[0], 'Navigate once, immediately before the terminal event');
        assert.equal(events.at(-1).kind, 'end');
        await caller.waitForURL(fx.url + landing, wait);
      } else assert.equal(caller.url(), fx.url + expectedContext.route);
      const cards = confirmation(events);
      assert.equal(cards.length, review ? 1 : 0);
      if (answer) {
        assert.equal(answers.length, answer.answersBefore + 1, 'Only the rendered card submitted an answer');
        assert.deepEqual(answers.at(-1), { token: answer.token, windowId, decision: answer.decision });
        assert.equal(cards[0].data.token, answer.token);
        await activeCard(caller).waitFor({ state: 'detached', ...wait });
      }
      await noObserverApproval();
      return { results, events, token: answer?.token };
    }
    async function repair(id) {
      const before = (await fx.log()).filter(row => row.toolId).length;
      const request = await clickRepair(caller);
      assert.equal(request.id, id, 'Repair targets the caller’s app');
      assert.equal(request.windowId, windowId, 'Repair stays in the caller window');
      assert.equal(replies.length, ++launches, 'Fix it launches once');
      await noObserverApproval();
      assert.equal(await repairAction(observer).count(), 0);
      return (await fx.log()).filter(row => row.toolId).slice(before);
    }
    async function reloadCaller() {
      await caller.reload({ waitUntil: 'domcontentloaded' });
      // Jenzi deliberately issues a new window-channel ID to a freshly loaded document.
      windowId = undefined;
    }
    return { caller, turn, repair, reloadCaller };
  }
  return { ...fx, windows, toolOutput };
}

async function selectedDesign(tab, appId, board, screen) {
  const actions = tab.getByRole('group', { name: 'Design actions' });
  await tab.getByRole('heading', { name: board.title, exact: true }).waitFor(wait);
  assert.equal(await tab.getByRole('combobox', { name: 'Switch app', exact: true }).inputValue(), appId);
  assert.equal(await actions.getByRole('combobox', { name: 'App', exact: true }).count(), 0, 'The sidebar alone picks the app');
  const selection = tab.getByRole('combobox', { name: 'Selected screen', exact: true });
  await selection.waitFor(wait);
  assert.equal(await selection.inputValue(), screen.id);
  const editor = tab.getByRole('complementary', { name: 'Design controls' })
    .locator('form').filter({ has: tab.getByRole('button', { name: 'Save screen', exact: true }) });
  assert.equal(await editor.locator('textarea[name="html"]').inputValue(wait), screen.html);
}

test('Dashboard → Design → Workspace → Secrets reviews and pushes only the approved saved revision.', { timeout: 300_000 }, async t => {
  const github = new FakeGitHub();
  const f = await journey(t, github);
  const { call, log, windows, toolOutput } = f;
  const { caller, turn, repair, reloadCaller } = await windows('/', '/');
  await caller.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor(wait);
  const name = 'Reviewed React App';
  let id, design, board, screen, selected, workspace;
  await turn('Create a React app and open its Design page.', { page: 'dashboard', route: '/' }, [
    tools('apps.create', { name, platform: 'react' }), open({ appId: '$step1.id', tab: 'Design' }),
  ], ([, created, opened]) => {
    const app = toolOutput(created, 'apps.create');
    assert.equal(app.name, name);
    assert.equal(app.platform, 'react');
    id = app.id;
    design = designRoute(id);
    const landing = toolOutput(opened, 'apps.open');
    assert.deepEqual([landing.appId, landing.route, landing.queued], [id, design, false]);
    for (const tool of ['apps.create', 'apps.open', 'shell.page_context', 'execute_delegated_tool']) proveTool(t, tool, 'lobby');
    return design;
  });
  const picker = caller.getByRole('combobox', { name: 'Switch app', exact: true });
  await picker.waitFor(wait).catch(async cause => {
    const body = await caller.locator('main').innerText({ timeout: 2_000 }).catch(() => '(no main content)');
    throw new Error('The created app did not render as selected in Design. Main content: ' + body.slice(0, 1000), { cause });
  });
  assert.equal(await picker.inputValue(), id);
  await caller.getByRole('heading', { name: 'No boards yet', exact: true }).waitFor(wait);
  const label = 'Approved design and React source';
  await turn('Create the board and screen, then select the saved screen.', { page: 'design', route: design, appId: id }, [
    tools('design.board.create', { title: 'Review Board' }),
    tools('design.screen.add', { boardId: '$step1.id', title: 'Review Screen', frame: 'phone', x: 0, y: 0, html: '<h1>' + label + '</h1>' }),
    open({ appId: id, boardId: '$step1.id', screenId: '$step2.id' }),
  ], ([, created, added, opened]) => {
    board = toolOutput(created, 'design.board.create');
    screen = toolOutput(added, 'design.screen.add');
    selected = designRoute(id, board.id, screen.id);
    const landing = toolOutput(opened, 'apps.open');
    assert.deepEqual([landing.appId, landing.boardId, landing.screenId, landing.selection, landing.route],
      [id, board.id, screen.id, { type: 'screen', id: screen.id }, selected]);
    return selected;
  });
  await selectedDesign(caller, id, board, screen);
  workspace = '/workspace?app=' + id + '&tab=preview';
  for (const tool of ['design.board.create', 'design.screen.add', 'apps.open', 'shell.page_context']) proveTool(t, tool, 'workspace');
  const picked = { page: 'design', route: selected, appId: id, boardId: board.id, screenId: screen.id, selection: { type: 'screen', id: screen.id } };
  await turn('Open the Preview tab for this app.', picked, [open({ appId: id, tab: 'Preview' })], ([, opened]) => {
    const landing = toolOutput(opened, 'apps.open');
    assert.deepEqual([landing.appId, landing.tab, landing.route], [id, 'preview', workspace]);
    return workspace;
  });
  await caller.getByRole('heading', { name, exact: true }).waitFor(wait);
  await caller.getByRole('tabpanel', { name: 'Preview' }).waitFor(wait);
  const workContext = { route: workspace, page: 'workspace', appId: id, tab: 'preview' };
  const table = '<table aria-label="Fixture comparison"><tbody><tr><th>Alpha</th><td>4</td></tr></tbody></table>';
  const graphic = '<svg role="img" aria-label="Fixture comparison" width="70" height="25"><rect width="40" height="20"/></svg>';
  const display = html => '\ndocument.body.insertAdjacentHTML("beforeend", ' + JSON.stringify(html) + ');';
  const bytes = source(label + ' (repaired)') + display(graphic);
  const runtimeError = 'Fixture saved runtime error';
  const broken = source(label) + display(table) + '\nthrow new Error(' + JSON.stringify(runtimeError) + ');';
  const preview = caller.frameLocator('iframe[title="React app preview"]');
  const initial = await call('workspace.read_source', { id });
  const reported = caller.waitForResponse(res => res.ok() && res.request().postDataJSON()?.tool === 'workspace.preview_errors', wait);
  void reported.catch(() => {});
  const edit = await turn('List the existing source. Implement the selected screen in React.', workContext, [
    tools('workspace.read', {}, true),
    tools('workspace.write_files', { files: [{ path: sourcePath, content: broken }] }),
  ]);
  const original = toolOutput(edit.results[1], 'workspace.read');
  assert.deepEqual(original, { platform: 'react', files: Object.keys(initial.files), assets: {} });
  const output = toolOutput(edit.results[2], 'workspace.write_files');
  assert.equal(output.built, true);
  assert.deepEqual([...output.changed].sort(), ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md',
    'core/ports.ts', 'jenzi-check.mjs', 'jenzi.json', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', sourcePath]);
  const failed = await call('workspace.read_source', { id });
  assert.notEqual(failed.revision.revisionId, initial.revision.revisionId, 'Edited Preview refreshes in place');
  assert.equal(failed.files[sourcePath], broken);
  await preview.getByRole('heading', { name: label, exact: true }).waitFor(wait);
  const chart = preview.getByRole('img', { name: 'Fixture comparison', exact: true });
  await preview.getByRole('table', { name: 'Fixture comparison', exact: true }).waitFor(wait);
  assert.equal(await chart.count(), 0, 'A visible data table does not satisfy the chart witness');
  assert.equal(caller.url(), f.url + workspace);
  assert.equal((await reported).request().postDataJSON().input.report.message, 'Uncaught Error: ' + runtimeError);
  const error = caller.getByRole('tabpanel', { name: 'Preview' }).getByRole('alert').filter({ hasText: runtimeError });
  await error.waitFor(wait);
  await scriptReactRepair(f, id, sourcePath, bytes);
  const rows = await repair(id);
  assert.deepEqual(rows.map(row => row.toolId), ['workspace.preview_status', 'workspace.read', 'workspace.write_files']);
  const status = toolOutput(rows[0].result, rows[0].toolId);
  assert.equal(status.shownRevision, failed.revision.revisionId, 'Fix it clears only the caller’s failed revision');
  assert.match(JSON.stringify(status.runtimeErrors), /Fixture saved runtime error/);
  assert.equal(toolOutput(rows[1].result, rows[1].toolId).content, broken);
  assert.equal(toolOutput(rows[2].result, rows[2].toolId).built, true);
  await preview.getByRole('heading', { name: label + ' (repaired)', exact: true }).waitFor(wait);
  await chart.waitFor(wait);
  const bar = await chart.locator('rect').boundingBox();
  assert.ok(bar?.width > 0 && bar.height > 0, 'The repaired Preview renders the chart, not a fallback table');
  assert.equal(await preview.getByRole('table', { name: 'Fixture comparison', exact: true }).count(), 0);
  await error.waitFor({ state: 'hidden', ...wait });
  const saved = await call('workspace.read_source', { id });
  assert.equal(saved.files[sourcePath], bytes);
  assert.notEqual(saved.revision.revisionId, failed.revision.revisionId);
  for (const tool of ['workspace.preview_status', 'workspace.read', 'workspace.write_files']) proveTool(t, tool, 'workspace');

  const secrets = '/secrets?app=' + id;
  await turn('Open this app’s Secrets page.', workContext, [open({ appId: id, tab: 'Secrets' })], () => secrets);
  const secretName = 'FIXTURE_BUILD_TOKEN';
  const secretValue = 'fixture-jenzi-value-' + randomBytes(12).toString('hex');
  const scope = caller.getByRole('combobox', { name: 'Scope', exact: true });
  await scope.locator(`option[value="${id}"]`).waitFor({ state: 'attached', ...wait });
  await scope.selectOption(id);
  await caller.getByLabel('Secret name').fill(secretName);
  await caller.getByLabel('Secret value', { exact: true }).fill(secretValue);
  await caller.getByRole('button', { name: 'Save secret' }).click();
  await caller.getByRole('row', { name: new RegExp(secretName) }).waitFor(wait);
  await reloadCaller();
  await scope.locator(`option[value="${id}"]`).waitFor({ state: 'attached', ...wait });
  assert.equal(new URL(caller.url()).searchParams.get('app'), id, 'Secrets reload retains the selected app');
  assert.equal(await scope.inputValue(), 'global');
  const destination = secrets;
  let receiptSubscriptions = 0;
  let failedSubscription = 0;
  const callerReady = Promise.withResolvers();
  await caller.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool !== 'shipping.watch_push_receipt') return route.fallback();
    const attempt = ++receiptSubscriptions;
    // Secrets can remount while restoring the selected app. Fail the settled watch, not
    // an earlier request that is already aborted by the time it sees the response.
    await callerReady.promise;
    if (!failedSubscription && attempt === receiptSubscriptions) {
      failedSubscription = attempt;
      return route.fulfill({ status: 503 });
    }
    return route.fallback();
  });
  // Reload after installing the watch interceptor. The destination form now shares the Secrets page.
  await reloadCaller();
  const synthetic = 'github_pat_' + randomBytes(28).toString('hex');
  await call('secrets.save', { name: 'GITHUB_TOKEN', value: synthetic });
  const readSecrets = await turn('Read only secret metadata, then open the source connection form.',
    { route: secrets, page: 'secrets', appId: id }, [tools('secrets.list', {}, true), tools('shipping.connect')], () => destination);
  const metadata = toolOutput(readSecrets.results[1], 'secrets.list');
  assert.deepEqual(metadata.filter(row => row.appId).map(row => [row.appId, row.name]), [[id, secretName]]);
  assert.ok(!JSON.stringify(readSecrets).includes(secretValue));
  assert.deepEqual(toolOutput(readSecrets.results[2], 'shipping.connect'), { href: destination, queued: true });
  proveTool(t, 'secrets.list', 'workspace');
  proveTool(t, 'shipping.connect', 'workspace');

  // Owner input only: the repository name, checked with the Secrets token through the fake's guarded HTTP port.
  github.folder = 'jenzi-' + id;
  const row = caller.getByRole('group', { name: 'GitHub source', exact: true });
  await row.waitFor(wait);
  await row.getByLabel('Repository (owner/name)', { exact: true }).fill(repo);
  const verified = caller.waitForResponse(r => r.request().method() === 'POST'
    && r.request().postDataJSON()?.tool === 'shipping.credential_save', wait);
  void verified.catch(() => {});
  await row.getByRole('button', { name: 'Verify and save', exact: true }).click();
  assert.equal((await verified).status(), 200);
  await row.getByText('Uses your GitHub token from Secrets.').waitFor(wait);
  assert.ok(github.calls.some(({ method, url }) => method === 'GET' && new URL(url).pathname === '/user'));
  assert.deepEqual(github.writeRoutes(), []);

  const reviewPush = button => turn('Plan a source push to the saved repository, then ask me to approve that plan.',
    { route: destination, page: 'secrets', appId: id }, [
      tools('shipping.push_plan', { repo }, true), tools('shipping.push', { planId: '$step1.planId' }),
    ], undefined, { button, async check(card) {
      const details = card.locator('details:has(> summary:text-is("Details"))');
      await details.locator('summary').click();
      const entry = (await log()).findLast(({ toolId }) => toolId === 'shipping.push_plan');
      assert.ok(entry, 'The rendered approval follows a real plan from the same scripted turn');
      const plan = toolOutput(entry.result, 'shipping.push_plan');
      assert.deepEqual([plan.repository, plan.folder, plan.revision], [repo, github.folder, saved.revision.revisionId]);
      assert.match(plan.digest, /^[a-f0-9]{64}$/);
      assert.ok((await card.locator('body').innerText()).includes(name));
      const disclosure = await details.innerText();
      for (const value of [github.folder, plan.revision, plan.digest]) assert.ok(disclosure.includes(value), 'Card discloses the reviewed app, revision and digest');
      assert.deepEqual(github.writeRoutes(), [], 'GitHub must not be written before Allow');
    } });
  const denied = await reviewPush('Deny');
  assert.equal(toolOutput(denied.results[2], 'shipping.push').pushed, false);
  assert.deepEqual(github.writeRoutes(), [], 'GitHub must not be written after Deny');
  const receiptIn = page => page.getByRole('status', { name: 'Source push receipt' });
  assert.equal(await receiptIn(caller).count(), 0, 'Deny must not produce a success receipt');
  const unavailable = caller.waitForResponse(response => response.status() === 503
    && response.request().postDataJSON()?.tool === 'shipping.watch_push_receipt', wait);
  callerReady.resolve();
  await unavailable;
  const receiptObserver = await f.page('/', { waitUntil: 'domcontentloaded' });
  const watching = receiptObserver.waitForResponse(response => response.ok()
    && response.request().postDataJSON()?.tool === 'shipping.watch_push_receipt', wait);
  void watching.catch(() => {});
  await receiptObserver.goto(f.url + destination, { waitUntil: 'domcontentloaded' });
  await watching;
  const { results, events, token } = await reviewPush('Allow once');
  assert.notEqual(token, denied.token);
  const plan = toolOutput(results[1], 'shipping.push_plan');
  const pushed = toolOutput(results[2], 'shipping.push');
  assert.deepEqual([pushed.pushed, pushed.commitSha], [true, github.commitSha]);
  for (const value of [secretValue, synthetic]) {
    assert.ok(!JSON.stringify([events, results, denied]).includes(value), 'No credential in turn output');
    assert.ok(!(await caller.locator('body').innerText()).includes(value), 'No credential in visible text');
  }
  assert.ok(!JSON.stringify(github.calls).includes(secretValue), 'App secret never reaches the transport');
  const writes = github.writeRoutes();
  assert.equal(writes.filter(route => route === 'POST /git/commits').length, 1);
  assert.equal(writes.filter(route => route === 'PATCH /git/refs/heads/main').length, 1);
  assert.equal(github.state.tip, github.commitSha);
  assert.equal(github.files.get('README.md').toString(), 'Outside the backup folder');
  const marker = JSON.parse(github.files.get(github.folder + '/jenzi-source.json'));
  assert.deepEqual([marker.appId, marker.revision, marker.digest], [id, saved.revision.revisionId, plan.digest]);
  assert.equal(github.files.get(github.folder + '/' + sourcePath).toString(), bytes);
  assert.deepEqual(marker.files.map(file => file.path), ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md',
    'core/ports.ts', 'jenzi-check.mjs', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', sourcePath]);
  for (const file of marker.files) {
    const blob = github.files.get(github.folder + '/' + file.path);
    assert.equal(blob.length, file.bytes);
    assert.equal(createHash('sha256').update(blob).digest('hex'), file.sha256);
  }
  assert.deepEqual(github.unexpected, []);
  proveTool(t, 'shipping.push_plan', 'workspace');
  proveTool(t, 'shipping.push', 'workspace');

  await t.test('Secrets shows the approved repaired revision receipt after one subscription 503', async () => {
    const receipt = receiptIn(caller);
    await receipt.waitFor(wait).catch(error => {
      throw new Error(`Expected the Secrets receipt after one subscription 503, saw ${receiptSubscriptions - failedSubscription} retry request(s).`, { cause: error });
    });
    assert.equal(receiptSubscriptions, failedSubscription + 1, 'Secrets should reconnect once after the 503 without remounting');
    assert.equal(await receipt.getByText(`Source pushed to ${pushed.repository} · ${pushed.branch}.`, { exact: true }).isVisible(), true);
    assert.equal(await receipt.getByText(marker.revision, { exact: true }).isVisible(), true);
    assert.equal(await receipt.getByRole('link', { name: `View commit ${github.commitSha}` }).getAttribute('href'), pushed.commitUrl);
    assert.equal(await receiptIn(receiptObserver).count(), 0, 'The same app in another window must not receive the receipt');
  });

  await caller.reload({ waitUntil: 'domcontentloaded' });
  await caller.getByRole('heading', { name: 'GitHub connections', exact: true }).waitFor(wait);
  assert.equal(caller.url().endsWith(destination), true);
  assert.deepEqual((await call('apps.list', {})).filter(app => app.id === id).map(({ name, platform }) => ({ name, platform })), [{ name, platform: 'react' }]);
  const persistedBoard = await call('design.board.open', { id, boardId: board.id });
  assert.equal(persistedBoard.title, board.title);
  assert.deepEqual(persistedBoard.screens, [screen]);
  const reloaded = await call('workspace.read_source', { id });
  assert.deepEqual([reloaded.revision, reloaded.files], [saved.revision, saved.files]);
});

test('Design → Workspace → app Secrets denies then approves deletion in the selected app only.', { timeout: 300_000 }, async t => {
  const { call, windows, toolOutput } = await journey(t);
  const app = await call('apps.create', { name: 'Selected app', platform: 'react' });
  const sibling = await call('apps.create', { name: 'Sibling app', platform: 'react' });
  const id = app.id;
  const raw = ['fixture-private-selected-12f7', 'fixture-private-sibling-48af', 'fixture-private-global-516c'];
  const savedRows = [];
  for (const [i, appId] of [id, sibling.id, undefined].entries()) {
    savedRows.push(await call('secrets.save', { appId, name: appId ? 'BUILD_TOKEN' : 'GLOBAL_TOKEN', value: raw[i] }));
  }
  const [target, control, global] = savedRows;
  const ownerRows = () => call('secrets.list', {});
  assert.deepEqual(await ownerRows(), savedRows);
  const initial = await call('workspace.read_source', { id });
  const bytes = source('Source must not change when deleting a secret');
  await call('workspace.write_files', { id, revision: initial.revision, files: { [sourcePath]: bytes } });
  const saved = await call('workspace.read_source', { id });
  const board = await call('design.board.create', { id, title: 'Selected Design Board' });
  const screen = await call('design.screen.add', { id, boardId: board.id, title: 'Selected Design Screen', frame: 'phone', html: '<h1>Selected screen</h1>' });
  const selection = designRoute(id, board.id, screen.id);
  const workspace = '/workspace?app=' + id + '&tab=code&file=web%2Fsrc%2Fmain.jsx';
  const secrets = '/secrets?app=' + id;
  const { caller, turn } = await windows(selection, '/secrets?app=' + sibling.id);
  await selectedDesign(caller, id, board, screen);
  const picked = { page: 'design', route: selection, appId: id, boardId: board.id, screenId: screen.id, selection: { type: 'screen', id: screen.id } };
  await turn('Read the selected Design screen and open its app source in Code.', picked, [
    tools('design.screen.read', { boardId: board.id, screenId: screen.id }, true), open({ appId: id, tab: 'Code', file: sourcePath }),
  ], ([, read, opened]) => {
    // Design returns native multimodal MCP content, with the screen as structured data.
    assert.ok(!read.isError && read.structuredContent, 'Read the selected screen through MCP');
    const detail = read.structuredContent;
    assert.deepEqual([detail.id, detail.revision, detail.html], [screen.id, screen.revision, screen.html]);
    const landing = toolOutput(opened, 'apps.open');
    assert.deepEqual([landing.appId, landing.route, landing.selection], [id, workspace, { type: 'file', id: sourcePath }]);
    return workspace;
  });
  const code = caller.getByRole('tabpanel', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Editor for ' + sourcePath }).waitFor(wait);
  assert.equal(await code.getByRole('textbox', { name: 'Editor for ' + sourcePath }).inputValue(), bytes);
  const workContext = { route: workspace, page: 'workspace', appId: id, tab: 'code', file: sourcePath, selection: { type: 'file', id: sourcePath } };
  await turn('Read the selected source file and open this app’s Secrets page.', workContext, [
    tools('workspace.read', { path: sourcePath }, true), open({ appId: id, tab: 'Secrets' }),
  ], ([, read, opened]) => {
    assert.deepEqual(toolOutput(read, 'workspace.read'), { path: sourcePath, content: bytes });
    const landing = toolOutput(opened, 'apps.open');
    assert.deepEqual([landing.appId, landing.page, landing.route], [id, 'secrets', secrets]);
    return secrets;
  });
  const secretRow = caller.getByRole('row', { name: /BUILD_TOKEN/ });
  await secretRow.waitFor(wait);
  assert.ok((await secretRow.innerText()).includes(app.name));
  assert.equal(await caller.getByRole('row', { name: /Sibling app/ }).count(), 0);
  assert.ok((await caller.getByRole('row', { name: /GLOBAL_TOKEN/ }).innerText()).includes('Jenzi (all projects)'));
  const secretContext = { route: secrets, page: 'secrets', appId: id };
  function noRaw(value) {
    for (const privateValue of raw) assert.ok(!JSON.stringify(value).includes(privateValue), 'No raw value in tool results or card events');
  }
  async function decide(button) {
    const result = await turn('List this app’s secret metadata and ask to delete the selected app’s BUILD_TOKEN.', secretContext, [
      tools('secrets.list', {}, true), tools('secrets.delete', { id: '$step1.0.id' }),
    ], undefined, { button, async check(card, srcdoc) {
      const text = await card.innerText();
      assert.ok(text.includes(`Delete ${target.name} from ${app.name} · ${id.slice(0, 8)}?`), 'The card identifies the selected credential scope');
      assert.ok(!text.includes(sibling.name) && !text.includes(sibling.id.slice(0, 8)));
      noRaw(srcdoc);
      assert.deepEqual(await ownerRows(), savedRows, 'All rows survive while the card is awaiting a decision');
    } });
    noRaw(result);
    // The list names every app's saved key; only the chosen one may be deleted.
    assert.deepEqual(toolOutput(result.results[1], 'secrets.list'), savedRows);
    return result;
  }
  const denied = await decide('Deny');
  const refusal = denied.results[2];
  assert.equal(refusal.isError, true, 'Deny must refuse the delegated tool');
  // The tool passed scope authorization. Its separate owner review must report an explicit Deny.
  assert.equal(refusal.content.find(block => block.type === 'text').text, 'The owner denied this action.');
  assert.equal(refusal.structuredContent?.code, 'BAD_REQUEST');
  assert.deepEqual(await ownerRows(), savedRows);
  await secretRow.waitFor(wait);
  const allowed = await decide('Allow once');
  assert.notEqual(allowed.token, denied.token, 'Approval after Deny requires a fresh card');
  toolOutput(allowed.results[2], 'secrets.delete');
  await caller.reload({ waitUntil: 'domcontentloaded' });
  await caller.getByRole('heading', { name: 'Secrets', exact: true }).waitFor(wait);
  const scope = caller.getByRole('combobox', { name: 'Scope', exact: true });
  await scope.locator(`option[value="${id}"]`).waitFor({ state: 'attached', ...wait });
  assert.equal(await scope.inputValue(), 'global');
  await secretRow.waitFor({ state: 'detached', ...wait });
  assert.deepEqual(await ownerRows(), [control, global]);
  proveTool(t, 'secrets.delete', 'workspace');
  proveTool(t, 'secrets.list', 'workspace');
  const persisted = await call('workspace.read_source', { id });
  assert.deepEqual([persisted.revision, persisted.files], [saved.revision, saved.files]);
  assert.equal((await call('design.view.read', { id })).lastBoardId, board.id);
  const persistedBoard = await call('design.board.open', { id, boardId: board.id });
  assert.deepEqual(persistedBoard.screens, [screen]);
  assert.deepEqual(await call('design.screen.read', { id, boardId: board.id, screenId: screen.id }), screen);
});

test('Reloading app Secrets keeps the selected app in the next assistant turn.', { timeout: 120_000 }, async t => {
  const { call, windows } = await journey(t);
  const { id } = await call('apps.create', { name: 'Reloaded Secrets app', platform: 'react' });
  const control = await call('apps.create', { name: 'Other Secrets app', platform: 'react' });
  const route = '/secrets?app=' + id;
  const { caller, turn } = await windows(route, '/secrets?app=' + control.id);
  const scope = caller.getByRole('combobox', { name: 'Scope', exact: true });
  const selected = async () => {
    await scope.locator(`option[value="${id}"]`).waitFor({ state: 'attached', ...wait });
    assert.equal(new URL(caller.url()).searchParams.get('app'), id);
  };
  await selected();
  await caller.reload({ waitUntil: 'domcontentloaded' });
  await selected();
  await turn('Read the current Secrets page context.', { route, page: 'secrets', appId: id }, []);
});

test('Shared chat renders a level-four heading instead of raw Markdown markers',
  { timeout: 90_000 }, async t => {
  const f = await journey(t);
  const caller = await f.page('/agent-chat', { waitUntil: 'domcontentloaded' });
  await f.send(caller, [], 'Fixture markdown depth');
  const dock = caller.getByRole('complementary', { name: 'Assistant' });
  await dock.getByText(/Before Sending.*Checklist/).waitFor(wait);
  assert.ok(await dock.getByRole('heading', { level: 4, name: 'Before Sending (Checklist)' }).isVisible(),
    'Jini rendered the level-four heading as raw Markdown instead of a heading');
});

test('The assistant menu still applies layout to Jini InfoTip wrappers', { timeout: 90_000 }, async t => {
  const f = await journey(t);
  const caller = await f.page('/agent-chat', { waitUntil: 'domcontentloaded' });
  const dock = caller.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await caller.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.getByRole('button', { name: 'Settings', exact: true }).click();
  const tips = caller.locator('.jini-dock-settings-menu-row > .jini-ui-info-tip, .jini-dock-settings-menu-heading-row > .jini-ui-info-tip');
  await tips.first().waitFor(wait);
  const margins = await tips.evaluateAll(nodes => nodes.map(node => {
    const { marginInlineStart, marginInlineEnd, flexShrink } = getComputedStyle(node);
    return { margin: Math.max(parseFloat(marginInlineStart), parseFloat(marginInlineEnd)), flexShrink };
  }));
  assert.ok(margins.length && margins.every(({ margin, flexShrink }) => margin > 0 && flexShrink === '0'),
    'The visible InfoTip wrappers lost the assistant menu’s spacing and flex rule: ' + JSON.stringify(margins));
});
