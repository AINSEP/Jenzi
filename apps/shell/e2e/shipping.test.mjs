import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPortPlan } from '../server/port-plan.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { FakeGitHub } from './fixtures/ship-fake-github.ts';
import { browserTab, assertBrowserRequest, openDownloads } from './browser-tab.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/ship-scratch/', import.meta.url));
const shot = (tab, name) => tab.screenshot({ path: join(scratchRoot, 'shots', name + '.png'), fullPage: true });

async function fixture(t, { browserReadyTimeoutMs } = {}) {
  await mkdir(join(scratchRoot, 'shots'), { recursive: true });
  const repoRoot = await mkdtemp(join(scratchRoot, 'checkout-'));
  // actionFixture restores its environment after the shell and browser close.
  const github = new FakeGitHub();
  const http = { send: async ({ request }) => {
    const url = new URL(request.url);
    if (url.href === 'https://octo.github.io/site/') {
      assert.equal(request.method, 'GET');
      assert.ok(!Object.keys(request.headers ?? {}).some(key => key.toLowerCase() === 'authorization'));
      return { status: 200, headers: { 'content-type': 'text/html' }, bodyText: github.site.html };
    }
    assert.equal(url.hostname, 'api.github.com', 'Fake GitHub received an unexpected transport host');
    const body = request.method === 'GET' && (url.pathname === '/user' ? { login: 'octo' }
      : url.pathname === '/repos/octo/site' ? { visibility: 'public', permissions: { push: true } } : undefined);
    if (body) {
      github.calls.push(request);
      return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body) };
    }
    return github.send(request);
  } };
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true,
    executionReadyTimeoutMs: browserReadyTimeoutMs, shellOptions: {
    portPlan: createPortPlan(Number(process.env.JENZI_PORT ?? 5520), process.env.JENZI_PORT_RANGE ?? '5520-5529'), repoRoot, agyConfigHome: repoRoot,
    folderPicker: { available: false, pick: async () => null },
    shippingTransport: { http },
  } });
  t.after(() => rm(repoRoot, { force: true, recursive: true }));
  const id = (await fx.call('apps.create', { name: 'Ship fixture', platform: 'react' })).id;
  // Ship reads the GitHub token from the Secrets page, so every Ship test starts with one saved there.
  const githubToken = 'github_pat_' + randomBytes(28).toString('hex');
  await fx.call('secrets.save', { name: 'GITHUB_TOKEN', value: githubToken });
  async function request(tool, input = {}) {
    return fx.request(tool, { id, ...input });
  }
  async function available(tool, input) {
    const response = await request(tool, input);
    const body = await response.clone().json();
    assert.notEqual(body.error, 'Unknown tool.', `${tool} is not available`);
    return response;
  }
  const page = () => fx.page('/secrets?app=' + id, browserReadyTimeoutMs ? { waitUntil: 'domcontentloaded', timeout: browserReadyTimeoutMs } : undefined);
  return { fx, id, github, request, available, page, githubToken };
}

const entry = label => ({ 'web/src/main.jsx': `import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>${label}</h1>);` });
const repo = 'octo/backups';

const assetPath = 'assets/photo.jpg';
const assetFixture = new URL('./fixtures/asset-blue.jpg', import.meta.url);

test('a Both source ZIP preserves the saved JPEG', { timeout: 120_000 }, async t => {
  const { fx } = await fixture(t);
  const { id } = await fx.call('apps.create', { name: 'Both with source assets', platform: 'linked' });
  const bytes = await readFile(assetFixture);
  const { revision } = await fx.call('workspace.read_source', { id });
  const logo = 'web/assets/café logo.svg';
  const svg = Buffer.from('\ufeff<svg xmlns="http://www.w3.org/2000/svg"/>');
  await fx.call('workspace.write_files', { id, revision, assets: { [assetPath]: bytes.toString('base64'), [logo]: svg.toString('base64') } });
  const output = await fx.call('shipping.download', { id, webOnly: false });
  const tab = await fx.page('/workspace?app=' + id);
  const url = new URL(output.url, fx.url).href;
  const archive = await tab.evaluate(async url => [...new Uint8Array(await (await fetch(url)).arrayBuffer())], url);
  const dir = await mkdtemp(join(scratchRoot, 'asset-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'source.zip');
  await writeFile(path, Buffer.from(archive));
  const { execFileSync } = await import('node:child_process');
  const saved = execFileSync('/usr/bin/unzip', ['-p', path, assetPath]);
  assert.equal(createHash('sha256').update(saved).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
  // Read the UTF-8 member name from the ZIP flag, independently of Info-ZIP's locale conversion.
  const savedSvg = execFileSync('python3', ['-c',
    'import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', path, logo]);
  assert.deepEqual(savedSvg, svg);
});

test('downloads the selected app revision', { timeout: 120_000 }, async t => {
  const { fx, id, github } = await fixture(t);
  const other = (await fx.call('apps.create', { name: 'Other fixture', platform: 'react' })).id;
  for (const [app, label] of [[other, 'Sibling app marker'], [id, 'Selected app marker']]) {
    const { revision } = await fx.call('workspace.read_source', { id: app });
    await fx.call('workspace.write_files', { id: app, revision, files: entry(label) });
  }
  // Growing an app keeps an explicit web-only download alongside complete source.
  await fx.call('apps.add_face', { id, face: 'mobile' });
  const appFiles = join(fx.profile, id, 'files');
  await mkdir(join(appFiles, '.git'), { recursive: true });
  await writeFile(join(appFiles, '.git', 'config'), 'excluded git state');
  await writeFile(join(appFiles, '.env'), 'excluded local config');
  const tab = await fx.page('/workspace?app=' + id);
  const download = tab.getByRole('button', { name: 'Download web ZIP', exact: true });
  await openDownloads(tab);
  await download.waitFor();
  await tab.getByRole('button', { name: 'Download source ZIP', exact: true }).waitFor();
  assert.equal(await tab.getByRole('link', { name: 'Ship', exact: true }).count(), 0);
  await shot(tab, 'source-zip');
  const attached = tab.waitForEvent('download', { timeout: 10_000 });
  void attached.catch(() => {});
  const offered = tab.waitForResponse(r => r.request().method() === 'POST'
    && r.request().postDataJSON()?.tool === 'shipping.download', { timeout: 10_000 });
  void offered.catch(() => {});
  await download.click();
  const offerResponse = await offered;
  assert.equal(offerResponse.request().postDataJSON().input.webOnly, true);
  assert.equal(offerResponse.status(), 200, 'Ship did not offer an archive');
  const zip = await attached;
  assert.match(zip.suggestedFilename(), /\.zip$/);
  const { spawnSync } = await import('node:child_process');
  const path = join(scratchRoot, 'download-check.zip');
  await zip.saveAs(path);
  const extract = (...args) => {
    const result = spawnSync('/usr/bin/unzip', [...args.slice(0, 1), path, ...args.slice(1)], { encoding: 'utf8' });
    assert.equal(result.status, 0, 'Could not read downloaded ZIP');
    return result.stdout;
  };
  try {
    const files = extract('-Z1').trim().split('\n').sort();
    assert.deepEqual(files, ['.github/workflows/checks.yml', '__tests__/integration/web-entry.test.mjs', 'check-generated.mjs',
      'core/ports.ts', 'jenzi-check.mjs', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', 'web/src/main.jsx']);
    const workflow = extract('-p', '.github/workflows/checks.yml');
    assert.match(workflow, /on: \[push, pull_request\]/);
    assert.match(workflow, /persist-credentials: false/);
    for (const step of ['run check', 'run check:generated', 'test', 'run build']) {
      // Each check runs even after an earlier one fails, so one run reports every failure.
      assert.ok(workflow.includes('if: ${{ !cancelled() }}\n        run: npm --ignore-scripts ' + step + '\n'), step);
    }
    assert.match(extract('-p', 'web/src/main.jsx'), /Selected app marker/);
    assert.match(extract('-p', 'web/index.html'), /src\/main\.jsx/);
    const pkg = JSON.parse(extract('-p', 'package.json'));
    assert.equal(pkg.dependencies.expo, undefined);
    assert.equal(pkg.scripts.start, undefined);
    assert.equal(pkg.scripts.check, 'node jenzi-check.mjs');
    assert.equal(pkg.scripts.test, 'node --test');
    assert.match(pkg.devDependencies['@jini-ai/devops'], /^\d+\.\d+\.\d+$/);
    assert.match(pkg.dependencies.react, /^\d+\.\d+\.\d+$/);
  } finally {
    await rm(path, { force: true });
  }
  await tab.keyboard.press('Escape');
  await tab.getByRole('dialog', { name: 'Download source', exact: true }).waitFor({ state: 'hidden' });
  const toolId = 'shipping.download';
  const { results: [result] } = await fx.send(tab, [{ toolId, input: {}, read: true }], 'Download the saved source of this app.');
  const output = toolOutput(result, toolId);
  const protectedUrl = new URL(output.url, fx.url);
  assert.equal(protectedUrl.origin, fx.url);
  const denied = await fetch(protectedUrl);
  assert.equal(denied.status, 403);
  const allowed = await tab.evaluate(url => fetch(url).then(response => ({ status: response.status,
    type: response.headers.get('content-type'), disposition: response.headers.get('content-disposition') })), protectedUrl.href);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.type, 'application/zip');
  assert.match(allowed.disposition, /^attachment;/);
  proveTool(t, toolId, 'workspace');
  assert.equal(github.calls.length, 0);
});

test('connects and reloads a verified GitHub credential without exposing it', { timeout: 120_000 }, async t => {
  const { fx, id, github, page, available, githubToken } = await fixture(t);
  const response = await available('shipping.connect');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).href, '/secrets?app=' + id);
  for (const repository of ['https://github.com@evil.test/octo/site', 'https://github.com/octo/site/issues', 'http://github.com/octo/site']) {
    assert.equal((await available('shipping.credential_save', { providerId: 'github', repository })).status, 400);
  }
  assert.equal(github.calls.length, 0);
  const tab = await browserTab(fx, '/secrets?app=' + id);
  await tab.getByRole('heading', { name: 'Connect GitHub source' }).waitFor({ timeout: 10_000 }).catch(async error => {
    // This check runs before entering any credential.
    throw new Error('GitHub connection form did not load. Visible status: ' +
      await tab.locator('.source-control-rows').innerText({ timeout: 1000 }).catch(() => '(not rendered)'), { cause: error });
  });
  assert.equal(await tab.getByRole('link', { name: 'Create a fine-grained GitHub token' }).getAttribute('href'),
    'https://github.com/settings/personal-access-tokens/new');
  assert.equal(await tab.getByRole('button', { name: /Review source push|Publish to Pages|Review Cloudflare publish/ }).count(), 0);
  assert.equal(await tab.getByLabel('Access token', { exact: true }).count(), 0, 'Ship must not ask for a second GitHub token');
  for (const [provider, repository, screen] of [
    ['GitHub source', repo, 'github-source-connection'],
    ['GitHub Pages', 'octo/site', 'github-pages-connection'],
  ]) {
    const row = tab.getByRole('group', { name: provider, exact: true });
    await shot(tab, screen);
    await row.getByText('EX: octocat/my-app', { exact: true }).waitFor();
    await row.getByLabel('Repository (owner/name)', { exact: true }).fill('https://github.com/' + repository + '/');
    const verified = tab.waitForResponse(r => r.request().method() === 'POST'
      && r.request().postDataJSON()?.tool === 'shipping.credential_save', { timeout: 10_000 });
    void verified.catch(() => {});
    await row.getByRole('button', { name: 'Verify and save', exact: true }).click();
    assert.equal((await verified).status(), 200, provider + ' failed verification through the injected guarded HTTP port');
    await assertBrowserRequest((await verified).request());
    await row.getByText('Uses your GitHub token from Secrets.').waitFor();
  }
  assert.equal(github.calls.filter(({ method, url }) => method === 'GET' && new URL(url).pathname === '/user').length, 2,
    'Save skipped fake provider verification');
  assert.equal(github.writes().length, 0);
  await shot(tab, 'github-connected');
  // Close the receipt stream and Vite reconnect client before stopping the old shell. Open
  // a clean launcher-bound context so the two rows must come from the restarted profile.
  await tab.context().close();
  await fx.restartShell();
  const reloaded = await page();
  const replacements = reloaded.getByText('Uses your GitHub token from Secrets.');
  await replacements.nth(1).waitFor();
  assert.equal(await replacements.count(), 2);
  const list = await available('shipping.connections');
  assert.equal(list.status, 200);
  const sealed = await readFile(join(fx.profile, 'secrets.json'), 'utf8');
  assert.ok(!sealed.includes(githubToken), 'The persisted vault contains a plaintext token');
  const serialized = await list.text();
  assert.ok(!serialized.includes(githubToken), 'Credential listing exposed the token');
  const { credentials: rows } = JSON.parse(serialized);
  assert.deepEqual(rows.map(({ providerId, repository, account }) => ({ providerId, repository, account })), [
    { providerId: 'github', repository: repo, account: 'octo' },
    { providerId: 'github-pages', repository: 'octo/site', account: 'octo' },
  ]);
  const verification = await available('shipping.verify', { providerId: 'github-pages' });
  assert.equal(verification.status, 200);
  assert.deepEqual(await verification.json(), { verified: true, providerId: 'github-pages', repository: 'octo/site', account: 'octo' });
  const { results: [listed, rechecked] } = await fx.turn([
    { toolId: 'shipping.connections', input: {}, read: true },
    { toolId: 'shipping.verify', input: { providerId: 'github-pages' }, read: true },
  ], id);
  assert.ok(!JSON.stringify([listed, rechecked]).includes(githubToken), 'Agent output exposed a secret');
  assert.deepEqual(toolOutput(listed, 'shipping.connections'), JSON.parse(serialized));
  assert.deepEqual(toolOutput(rechecked, 'shipping.verify'), { verified: true, providerId: 'github-pages', repository: 'octo/site', account: 'octo' });
  proveTool(t, 'shipping.connections', 'workspace');
  proveTool(t, 'shipping.verify', 'workspace');
  assert.equal(github.writes().length, 0);
  assert.deepEqual(github.unexpected, []);
});

test('Ship asks for the GitHub token on the Secrets page when none is saved, then uses the saved one', { timeout: 120_000 }, async t => {
  const { fx, page, request } = await fixture(t);
  const [{ id: tokenRow }] = (await fx.call('secrets.list', {})).filter(row => row.name === 'GITHUB_TOKEN');
  await fx.call('secrets.delete', { id: tokenRow });
  const tab = await page();
  await tab.getByText('Add your GitHub token on the Secrets page first.').first().waitFor({ timeout: 10_000 });
  assert.equal(await tab.getByRole('heading', { name: 'Secrets', exact: true }).count(), 1);
  const refused = await request('shipping.credential_save', { providerId: 'github', repository: repo });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /Add your GitHub token on the Secrets page first\./);
});

test('a refused repository message goes away once the person types another one', { timeout: 120_000 }, async t => {
  const { page } = await fixture(t);
  const tab = await page();
  const row = tab.getByRole('group', { name: 'GitHub source', exact: true });
  const field = row.getByLabel('Repository (owner/name)', { exact: true });
  await field.fill('not a repository');
  await row.getByRole('button', { name: 'Verify and save', exact: true }).click();
  await row.getByRole('alert').first().waitFor({ timeout: 10_000 });
  await field.fill(repo);
  assert.equal(await row.getByRole('alert').count(), 0, 'The message about the old entry is still on screen');
});

test('replaces a saved GitHub slot twice without reloading', { timeout: 90_000 }, async t => {
  const { page, github } = await fixture(t);
  const tab = await page();
  const row = tab.getByRole('group', { name: 'GitHub source', exact: true });
  await row.waitFor({ timeout: 10_000 });
  for (let pass = 0; pass < 3; pass++) {
    await row.getByLabel('Repository (owner/name)', { exact: true }).fill(repo);
    const saved = tab.waitForResponse(r => r.request().method() === 'POST'
      && r.request().postDataJSON()?.tool === 'shipping.credential_save', { timeout: 10_000 });
    void saved.catch(() => {});
    await row.getByRole('button', { name: pass ? 'Verify and replace' : 'Verify and save', exact: true }).click();
    assert.equal((await saved).status(), 200, 'GitHub credential save ' + (pass + 1) + ' used a stale slot ID');
    await row.getByText('Uses your GitHub token from Secrets.').waitFor();
  }
  assert.equal(github.writes().length, 0);
});

async function reviewSource(fx, tab) {
  const { results } = await fx.send(tab, [{ toolId: 'shipping.push_plan', input: { repo }, read: true }], 'Review the saved source push.');
  const plan = toolOutput(results[0], 'shipping.push_plan');
  const pending = fx.send(tab, [{ toolId: 'shipping.push', input: { planId: plan.planId } }], 'Ask for approval before pushing this plan.');
  void pending.catch(() => {});
  return { plan, pending };
}

test('Chat source push review keeps the folder ID under Details', { timeout: 120_000 }, async t => {
  const { fx, id, github, page, request } = await fixture(t);
  const folder = github.folder = 'jenzi-' + id;
  github.state.tip = 'a'.repeat(40);
  assert.equal((await request('shipping.credential_save', {
    providerId: 'github', repository: repo,
  })).status, 200);
  const { revision } = await fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision, files: entry('Folder disclosure fixture') });
  const tab = await page();
  const { pending } = await reviewSource(fx, tab);
  const frame = tab.frameLocator('iframe[title="Confirm action"]');
  const deny = frame.getByRole('button', { name: 'Deny', exact: true });
  await deny.waitFor();
  const approve = frame.getByRole('button', { name: 'Allow once', exact: true });
  assert.match(await approve.getAttribute('class'), /mcpui-button-danger/);
  const details = frame.locator('details:has(> summary:text-is("Details"))');
  const collapsed = await frame.locator('body').innerText();
  assert.ok(!collapsed.includes(folder));
  assert.match(collapsed, /Ship fixture/);
  assert.equal(await details.count(), 1);
  assert.equal(await details.getAttribute('open'), null);
  await shot(tab, 'push-plan-summary');
  await details.locator('summary').click();
  assert.ok((await details.innerText()).includes(folder));
  await shot(tab, 'push-plan-details');
  assert.deepEqual(github.writeRoutes(), [], 'Review and Details must not push anything');
  await deny.click();
  const denied = toolOutput((await pending).results[0], 'shipping.push');
  assert.equal(denied.pushed, false);
  assert.match(denied.message, /did not approve/);
  assert.deepEqual(github.writeRoutes(), [], 'Denying the approval must not push anything');
});

test('push approval is one unclipped card with a plain summary and optional technical details', { timeout: 120_000 }, async t => {
  const { fx, id, github, page, request } = await fixture(t);
  github.folder = 'jenzi-' + id;
  github.state.tip = 'a'.repeat(40);
  const saved = await request('shipping.credential_save', {
    providerId: 'github', repository: repo,
  });
  assert.equal(saved.status, 200);
  const { revision } = await fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision, files: entry('Approval fixture') });
  const tab = await page();
  await tab.setViewportSize({ width: 800, height: 500 });
  const { plan, pending } = await reviewSource(fx, tab);
  const review = tab.locator('[data-agent-element="chat-transcript"]').getByRole('group', { name: 'Confirm action' });
  const frame = review.frameLocator('iframe');
  const allow = frame.getByRole('button', { name: 'Allow once', exact: true });
  await allow.waitFor();
  assert.equal(await tab.getByRole('dialog', { name: 'Confirm action' }).count(), 0);
  const singleCard = await review.evaluate(el => {
    const style = getComputedStyle(el);
    return style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0;
  });
  const body = frame.locator('body');
  const summary = await body.innerText();
  const technical = [github.folder, plan.tip, plan.revision, plan.digest];
  const disclosure = frame.locator('details:has(> summary:text-is("Details"))');
  const hasDetails = await disclosure.count() === 1;
  await shot(tab, 'approval-polish-summary');
  if (hasDetails) await disclosure.locator('summary').click();
  const expanded = await body.innerText();
  const frameElement = review.locator('iframe');
  const frameHandle = await (await frameElement.elementHandle()).contentFrame();
  const fits = await frameHandle.waitForFunction(() =>
    document.body.getBoundingClientRect().height <= window.innerHeight + 1, undefined, { timeout: 2_000 }).then(() => true, () => false);
  if (hasDetails) await shot(tab, 'approval-polish-details');

  github.state.tip = 'b'.repeat(40);
  await allow.click();
  const refusal = (await pending).results[0];
  assert.ok(refusal.isError);
  assert.deepEqual(github.writeRoutes(), [], 'A changed branch must not receive a push');
  assert.match(JSON.stringify(refusal), /Nothing was pushed\./);
  assert.deepEqual({
    singleCard,
    summary: ['Ship fixture', repo, plan.branch, 'Files', String(plan.fileCount)].every(value => summary.includes(value)),
    technicalHidden: technical.every(value => !summary.includes(value)),
    technicalAvailable: hasDetails && technical.every(value => expanded.includes(value)),
    fits,
    plainStaleMessage: /The GitHub branch changed since you reviewed this push\. Review a new plan before pushing\./.test(JSON.stringify(refusal)),
  }, { singleCard: true, summary: true, technicalHidden: true, technicalAvailable: true, fits: true, plainStaleMessage: true },
  'Push approval needs one unclipped Jini card, a readable summary, and a closed technical disclosure');
});

test('push requires its own approval and pins the source and tip', { timeout: 360_000 }, async t => {
  const { fx, id, github, available, page, request } = await fixture(t, { browserReadyTimeoutMs: 150_000 });
  const response = await available('shipping.push_plan', { repo, windowId: randomUUID() });
  assert.equal(response.status, 400, 'Push planning without a verified source slot must fail closed');
  const noWrites = stage => assert.deepEqual(github.writeRoutes(), [], stage);
  noWrites('missing credential');
  github.folder = 'jenzi-' + id;
  const save = await request('shipping.credential_save', {
    providerId: 'github', repository: repo,
  });
  assert.equal(save.status, 200);
  async function setSource(label) {
    const { revision } = await fx.call('workspace.read_source', { id });
    await fx.call('workspace.write_files', { id, revision, files: entry(label) });
    return entry(label)['web/src/main.jsx'];
  }
  await setSource('Source at plan time');
  async function waitForPushForm(tab) {
    return tab.getByRole('group', { name: 'GitHub source', exact: true }).waitFor({ timeout: 12_000 }).catch(async cause => {
      await shot(tab, 'push-form-diagnostic');
      const detail = (await tab.locator('body').innerText()).slice(0, 1500);
      if (await tab.getByTestId('kit-error-boundary').count()) {
        const browser = await tab.context().newCDPSession(tab);
        await browser.send('Debugger.enable');
        let observe;
        const captured = new Promise(resolve => { observe = resolve; });
        browser.on('Debugger.paused', async event => {
          const description = event.data?.description;
          if (description && /connectedship|shippingbackup|gitbackup|adminkitprovider|fetch-query hooks/i.test(description)) observe(description);
          await browser.send('Debugger.resume').catch(() => {});
        });
        await browser.send('Debugger.setPauseOnExceptions', { state: 'all' });
        try {
          await tab.getByRole('button', { name: 'Try again', exact: true }).click({ timeout: 2500 }).catch(() => {});
          const diagnostic = await Promise.race([captured, new Promise(resolve => setTimeout(resolve, 6000))]);
          if (diagnostic) t.diagnostic(diagnostic);
        } finally { await browser.detach(); }
      }
      throw new Error('Push form unavailable at ' + tab.url() + '\n' + detail, { cause });
    });
  }
  let tab = await page();
  await waitForPushForm(tab);
  const frame = tab.locator('iframe[title="Confirm action"]');
  let card = tab.frameLocator('iframe[title="Confirm action"]');
  const planTool = 'shipping.push_plan';
  const pushTool = 'shipping.push';
  const agentPlan = await fx.send(tab, [{ toolId: planTool, input: { repo }, read: true }], 'Plan a source push to the saved GitHub repository.');
  const plan = toolOutput(agentPlan.results[0], planTool);
  assert.equal(plan.repository, repo);
  assert.equal(plan.folder, github.folder);
  assert.equal(plan.branch, 'main');
  assert.equal(plan.tip, github.state.tip);
  noWrites('agent plan did not write');
  const direct = await request(pushTool, { planId: plan.planId, confirmed: true });
  assert.equal(direct.status, 400, 'A model or raw caller cannot supply its own approval');
  const headless = await fx.turn([{ toolId: pushTool, input: { planId: plan.planId } }], id, { message: 'Try to push without an approval channel.' });
  assert.match(JSON.stringify(headless.results[0]), /denied|approval|confirm/i);
  noWrites('no card');
  const denied = fx.send(tab, [{ toolId: pushTool, input: { planId: plan.planId } }], 'Ask me before pushing the planned source.');
  void denied.catch(() => {});
  await card.getByRole('button', { name: 'Deny', exact: true }).waitFor({ timeout: 20_000 });
  const html = await frame.getAttribute('srcdoc');
  const token = /"token":"([\da-f-]{36})"/.exec(html)?.[1];
  assert.ok(token, 'The real approval card has a one-use token');
  const wrong = await request('workspace.confirmation_answer', { token, windowId: randomUUID(), decision: 'approve' });
  assert.equal(wrong.status, 400, 'The card is bound to its originating window');
  noWrites('wrong window');
  await card.getByRole('button', { name: 'Deny', exact: true }).click();
  const deniedResult = await denied;
  assert.equal(deniedResult.events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html).length, 1);
  assert.equal(toolOutput(deniedResult.results[0], pushTool).pushed, false);
  noWrites('denial');

  // A separate owner window starts its own plan and receives its own approval card.
  tab = await page();
  card = tab.frameLocator('iframe[title="Confirm action"]');
  const allow = card.getByRole('button', { name: 'Allow once', exact: true });
  let pending;
  async function openPushCard() {
    const review = await reviewSource(fx, tab);
    const reviewed = review.plan;
    pending = review.pending;
    await allow.waitFor({ timeout: 15_000 });
    assert.match(await card.locator('body').innerText(), /octo\/backups/);
    const details = card.locator('details:has(> summary:text-is("Details"))');
    await details.locator('summary').click();
    const disclosure = await details.innerText();
    for (const reviewedValue of [github.folder, github.state.tip, reviewed.revision, reviewed.digest]) {
      assert.ok(disclosure.includes(reviewedValue), 'The card did not disclose a pinned plan value');
    }
    await details.locator('summary').click();
    return reviewed;
  }
  async function approve() {
    const answered = tab.waitForRequest(r => r.method() === 'POST' && r.postDataJSON()?.tool === 'workspace.confirmation_answer');
    void answered.catch(() => {});
    await allow.click();
    return (await answered).postDataJSON().input;
  }
  await openPushCard();
  const approvedBytes = await setSource('Approved source bytes');
  await approve();
  assert.match(JSON.stringify((await pending).results[0]), /source.+changed/i);
  noWrites('stale source after the card opened');
  await openPushCard();
  github.state.tip = 'b'.repeat(40);
  await approve();
  assert.match(JSON.stringify((await pending).results[0]), /branch.+changed/i);
  noWrites('stale branch after the card opened');
  github.state.folderExists = true;
  const collision = await request(planTool, { repo, windowId: randomUUID() });
  assert.equal(collision.status, 400, 'An unrelated folder is not replaceable');
  assert.match((await collision.json()).error, /unrelated folder/i);
  github.state.folderExists = false;
  noWrites('unrelated folder');

  const fresh = await openPushCard();
  noWrites('opening a fresh approval card did not write');
  await shot(tab, 'push-approval');
  const answer = await approve();
  const commit = tab.getByRole('link', { name: 'View commit ' + github.commitSha, exact: true });
  await commit.waitFor({ timeout: 20_000 });
  const link = 'https://github.com/' + repo + '/commit/' + github.commitSha;
  assert.equal(await commit.getAttribute('href'), link);
  const outcome = toolOutput((await pending).results[0], pushTool);
  assert.deepEqual([outcome.pushed, outcome.commitSha, outcome.commitUrl], [true, github.commitSha, link]);
  await commit.scrollIntoViewIfNeeded();
  await shot(tab, 'push-result');
  const writes = github.writeRoutes();
  const replay = await request('workspace.confirmation_answer', answer);
  assert.equal(replay.status, 400);
  const repeated = await fx.request(pushTool, { id, planId: fresh.planId, windowId: answer.windowId }, 'text/event-stream');
  const repeatedEvents = await repeated.text();
  assert.match(repeatedEvents, /no longer active in this window/);
  assert.doesNotMatch(repeatedEvents, /event: window/);
  assert.deepEqual(github.writeRoutes(), writes, 'Replaying either the answer or the execution adds zero provider writes');
  assert.equal(writes.filter(route => route === 'PATCH /git/refs/heads/main').length, 1);
  assert.equal(writes.filter(route => route === 'POST /git/commits').length, 1);
  assert.ok(!writes.some(route => /^POST \/git\/refs|^POST \/(?:user|orgs)/.test(route)));
  const ref = github.writes().find(write => write.method === 'PATCH');
  const refUpdate = JSON.parse(Buffer.from(ref.body));
  assert.equal(refUpdate.sha, github.commitSha);
  assert.equal(refUpdate.force ?? false, false, 'GitHub defaults an omitted force flag to false');
  assert.equal(github.state.tip, github.commitSha);
  const prefix = github.folder + '/';
  assert.equal(github.files.get(prefix + 'web/src/main.jsx').toString(), approvedBytes);
  assert.equal(github.files.get('README.md').toString(), 'Outside the backup folder');
  const { files, digest, revision, appId } = JSON.parse(github.files.get(prefix + 'jenzi-source.json'));
  assert.equal(appId, id);
  assert.equal(digest, fresh.digest);
  assert.equal(revision, fresh.revision);
  assert.match(JSON.parse(github.files.get(prefix + 'package.json')).dependencies.react, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(files.map(({ path }) => path), ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md',
    'core/ports.ts', 'jenzi-check.mjs', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', 'web/src/main.jsx']);
  assert.deepEqual([...github.files.keys()], ['README.md', ...files.map(({ path }) => prefix + path), prefix + 'jenzi-source.json']);
  for (const { path, bytes, sha256 } of files) {
    const actual = github.files.get(prefix + path);
    assert.equal(actual.length, bytes);
    assert.equal(createHash('sha256').update(actual).digest('hex'), sha256);
  }
  const nextPlan = await request(planTool, { repo, windowId: answer.windowId });
  assert.equal(nextPlan.status, 200, 'The app’s own source folder can be planned again');
  assert.equal((await nextPlan.json()).folderExists, true);
  assert.deepEqual(github.writeRoutes(), writes, 'Planning the managed folder did not write');
  assert.deepEqual(github.unexpected, []);
});

test('publishes the approved static revision and reports only verified live', { timeout: 120_000 }, async t => {
  const { github, available, request, fx, id, page, githubToken: token } = await fixture(t);
  const response = await available('shipping.publish_plan');
  assert.equal(response.status, 400, 'Pages planning without a verified Pages slot must fail closed');
  assert.equal(github.writes().length, 0);
  assert.equal((await request('shipping.credential_save', { providerId: 'github-pages', repository: 'octo/site' })).status, 200);
  async function save(label) {
    const { revision } = await fx.call('workspace.read_source', { id });
    return fx.call('workspace.write_files', { id, revision,
      files: { 'web/src/App.jsx': `export default function App() { return <h1>${label}</h1>; }` } });
  }
  await save('Pages first');
  const tab = await page();
  const planTool = 'shipping.publish_plan';
  const publish = 'shipping.publish';
  const action = async (toolId, input = {}) => (await fx.send(tab, [{ toolId, input, read: toolId !== publish }], 'Check this Pages deployment.')).results[0];
  const plan = async () => toolOutput(await action(planTool), planTool);
  assert.ok((await action(planTool)).isError, 'A missing gh-pages branch must not be created');
  github.site.tip = 'a'.repeat(40);
  const decide = async ({ planId }, name) => {
    const turn = action(publish, { planId });
    const card = tab.frameLocator('iframe[title="Confirm action"]');
    await Promise.race([card.getByRole('button', { name, exact: true }).waitFor(), turn.then(() => assert.fail('Published without approval'))]);
    assert.match(await card.locator('body').innerText(), /octo\/site/);
    await card.getByRole('button', { name, exact: true }).click();
    return turn;
  };
  const first = await plan();
  assert.equal(first.tip, github.site.tip);
  assert.equal(toolOutput(await decide(first, 'Deny'), publish).published, false);
  assert.ok((await action(publish, { planId: first.planId })).isError);
  const stale = await plan();
  await save('Approved Pages app');
  assert.ok((await decide(stale, 'Allow once')).isError);
  const moved = await plan();
  github.site.tip = 'b'.repeat(40);
  assert.ok((await decide(moved, 'Allow once')).isError);
  assert.equal(github.writes().length, 0, 'Refusal, replay, stale revision or moved tip wrote to GitHub');
  const fresh = await plan();
  const result = toolOutput(await decide(fresh, 'Allow once'), publish);
  assert.equal(result.live, false, 'An earlier build is still live');
  assert.deepEqual(github.writeRoutes().filter(route => route.includes('/git/refs')), ['PATCH /repos/octo/site/git/refs/heads/gh-pages']);
  assert.ok((await action(publish, { planId: fresh.planId })).isError);
  const status = async () => toolOutput(await action('shipping.publish_status'), 'shipping.publish_status');
  github.site.built = github.site.tip;
  assert.equal((await status()).live, false, 'A matching commit with an old page is not live');
  github.site.html = github.site.upload;
  assert.ok(!github.site.html.includes(token));
  assert.doesNotMatch(github.site.html, /application\/x-jenzi-preview|data-jenzi-entry|__jenziPreviewRenderFault|app\.sqlite/);
  const workspace = await fx.page('/workspace?app=' + id);
  await openDownloads(workspace);
  await workspace.getByRole('button', { name: 'Download web ZIP' }).waitFor();
  await workspace.keyboard.press('Escape');
  assert.equal(await workspace.getByText('Published at', { exact: true }).count(), 0);
  const verified = await status();
  assert.equal(verified.live, true);
  assert.equal(verified.revision, fresh.revision);
  assert.equal(verified.url, 'https://octo.github.io/site/');
  await workspace.getByText('Published at', { exact: true }).waitFor();
  const live = workspace.getByRole('link', { name: verified.url, exact: true });
  await live.waitFor({ timeout: 5000 });
  assert.equal(await live.getAttribute('href'), verified.url);
  const callCount = github.calls.length;
  await workspace.reload();
  await live.waitFor();
  const sibling = await fx.call('apps.create', { name: 'Unpublished', platform: 'react' });
  await workspace.goto(fx.url + '/workspace?app=' + sibling.id);
  await openDownloads(workspace);
  await workspace.getByRole('button', { name: 'Download web ZIP' }).waitFor();
  await workspace.keyboard.press('Escape');
  assert.equal(await live.count(), 0);
  await workspace.goBack();
  await live.waitFor();
  assert.equal(await live.getAttribute('href'), verified.url);
  assert.equal(github.calls.length, callCount, 'Opening a workspace must not contact GitHub');
  assert.equal(toolOutput(await decide(await plan(), 'Deny'), publish).published, false);
  assert.equal(github.writeRoutes().filter(route => route.includes('/git/refs')).length, 1);
  const visitor = await fx.page();
  await visitor.route('https://octo.github.io/site/', route => route.fulfill({ contentType: 'text/html', body: github.site.html }));
  await visitor.goto(verified.url);
  await visitor.getByRole('heading', { name: 'Approved Pages app' }).waitFor();
  assert.deepEqual(github.unexpected, []);
  for (const tool of [planTool, publish, 'shipping.publish_status']) proveTool(t, tool, 'workspace');
});

for (const platform of ['react', 'vue']) {
  test(`private ${platform} backup keeps app-owned manifest and HTML in the approved fake GitHub tree`, async t => {
    const { fx, id: webId, github, githubToken } = await fixture(t);
    const id = platform === 'react' ? webId : (await fx.call('apps.create', { platform, name: 'Vue backup' })).id;
    const read = () => fx.call('workspace.read_source', { id });
    if (platform === 'react') {
      await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: entry('Archive') });
    }
    const root = join(fx.profile, id, 'files');
    const { files } = await read();
    const html = platform === 'react' ? 'web/index.html' : 'index.html';
    const manifest = JSON.parse(files['package.json']);
    manifest.scripts.verify = 'node --version';
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(join(root, html), '<!-- owner markup -->\n' + files[html]);
    await writeFile(join(root, '.env'), 'TOKEN=' + githubToken);
    const saved = await read();
    github.folder = 'jenzi-' + id;
    github.state.tip = 'a'.repeat(40);
    await fx.call('shipping.credential_save', { id, providerId: 'github', repository: repo });
    const outcome = await fx.turn([
      { toolId: 'shipping.push_plan', input: {}, read: true },
      { toolId: 'shipping.push', input: { planId: '$step0.planId' } },
    ], id, { onApproval: () => {
      assert.deepEqual(github.writeRoutes(), []);
      return 'approve';
    } });
    assert.equal(outcome.approvals, 1);
    assert.equal(toolOutput(outcome.results[1], 'shipping.push').commitSha, github.commitSha);
    const uploaded = path => github.files.get(github.folder + '/' + path)?.toString();
    assert.equal(JSON.parse(uploaded('jenzi-source.json')).revision, saved.revision.revisionId);
    assert.equal(uploaded(html), saved.files[html]);
    assert.deepEqual(JSON.parse(uploaded('package.json')), manifest);
    assert.equal(uploaded('.env'), undefined);
    assert.ok([...github.files.values()].every(bytes => !bytes.includes(githubToken)));
    assert.deepEqual(github.unexpected, []);
  });
}

for (const kind of ['linked', 'add-mobile', 'expo']) {
  test(`GitHub commits all approved ${kind} sources through the fake transport`, { timeout: 180_000 }, async t => {
    const { fx, id: webId, github, githubToken } = await fixture(t);
    const id = kind === 'add-mobile' ? webId : (await fx.call('apps.create', { platform: kind, name: 'Source backup' })).id;
    if (kind !== 'linked') {
      const { revision } = await fx.call('workspace.read_source', { id });
      const shared = { 'core/hooks.ts': 'export const marker = "Shared code";\n' };
      const screen = { 'mobile/src/App.tsx': 'import { Text } from "react-native"; export default function App() { return <Text>Mobile</Text>; }' };
      await fx.call('workspace.write_files', { id, revision, files: { ...shared, ...kind === 'expo' ? screen : entry('Web marker') } });
      if (kind === 'add-mobile') await fx.call('apps.add_face', { id, face: 'mobile' });
    }
    const { files, revision } = await fx.call('workspace.read_source', { id });
    const source = join(fx.profile, id, 'files');
    await writeFile(join(source, '.env'), 'TOKEN=' + githubToken);
    await mkdir(join(source, '.git'), { recursive: true });
    await symlink(join(source, '.env'), join(source, '.git', 'config'));
    github.folder = 'jenzi-' + id;
    github.state.tip = 'a'.repeat(40);
    await fx.call('shipping.credential_save', { id, providerId: 'github', repository: repo });
    if (kind !== 'add-mobile') {
      for (const tool of ['shipping.download', 'shipping.publish_plan']) {
        const webOnly = tool === 'shipping.download' && kind === 'linked' ? { webOnly: true } : {};
        assert.equal((await fx.request(tool, { id, ...webOnly, windowId: randomUUID() })).status, 400, tool + ' retained its web-only gate');
      }
    }
    const outcome = await fx.turn([
      { toolId: 'shipping.push_plan', input: {}, read: true },
      { toolId: 'shipping.push', input: { planId: '$step0.planId' } },
    ], id, { onApproval: () => {
      assert.deepEqual(github.writeRoutes(), [], 'No provider writes before the owner decision');
      return 'approve';
    } });
    assert.equal(outcome.approvals, 1);
    const plan = toolOutput(outcome.results[0], 'shipping.push_plan');
    assert.equal(toolOutput(outcome.results[1], 'shipping.push').commitSha, github.commitSha);
    const uploaded = path => github.files.get(github.folder + '/' + path)?.toString();
    const manifest = JSON.parse(uploaded('jenzi-source.json'));
    assert.equal(manifest.digest, plan.digest);
    assert.equal(manifest.revision, revision.revisionId);
    assert.ok(JSON.parse(uploaded('package.json')).dependencies.expo);
    const expected = Object.keys(files).filter(path => path !== 'jenzi.json').sort();
    assert.deepEqual(manifest.files.map(row => row.path), expected);
    assert.ok(expected.includes('mobile/src/App.tsx') && expected.some(path => path.startsWith('core/')));
    assert.equal(expected.some(path => path.startsWith('web/src/')), kind !== 'expo');
    for (const path of expected) assert.equal(uploaded(path), files[path], path);
    assert.deepEqual([...github.files.keys()].sort(), ['README.md', ...[...expected, 'jenzi-source.json'].map(path => github.folder + '/' + path)].sort());
    assert.ok([...github.files.values()].every(bytes => !bytes.includes(githubToken)));
    assert.deepEqual(github.unexpected, []);
  });
}


test('odd asset names stay on disk and do not block opening, saving, preview or export', { timeout: 120_000 }, async t => {
  const { fx, id } = await fixture(t);
  const invalid = ['Icon\r', 'shot 12:30.png', 'a?.png', 'space.png ', 'dot.png.'];
  const excluded = ['vault.svg', 'credentials.json', '100%.png', 'cafe\u0301.png', 'Screenshot\u202f12.png', 'data.db', 'restore-point-test.svg'];
  const root = join(fx.profile, id, 'files', 'assets');
  await mkdir(root, { recursive: true });
  const names = [...invalid, ...excluded];
  for (const name of names) await writeFile(join(root, name), 'fixture');
  const source = await fx.call('workspace.read_source', { id });
  assert.deepEqual(source.skipped.map(row => row.path).sort(), invalid.map(name => 'assets/' + name).sort());
  const saved = await fx.call('workspace.write_files', { id, revision: source.revision, files: entry('Working with stray assets') });
  assert.deepEqual(saved.skipped, source.skipped);
  const preview = await fx.call('workspace.preview', { id });
  assert.match(preview.artifact.html, /Working with stray assets/);
  assert.deepEqual(preview.skipped, source.skipped);
  const zip = await fx.call('shipping.download', { id });
  assert.deepEqual(zip.skipped.map(row => row.path).sort(), names.map(name => 'assets/' + name).sort());
  assert.ok(zip.skipped.every(row => row.reason));
  for (const name of names) assert.equal(await readFile(join(root, name), 'utf8'), 'fixture');
  const omitted = 'assets/shot 12:30.png';
  assert.match(source.skipped.find(row => row.path === omitted).reason, /nonportable path segment/i);
  const picture = `import picture from '../../${omitted}'; document.body.textContent = picture;`;
  const refused = await fx.request('workspace.write_files', { id, revision: saved.revision, files: { 'web/src/main.jsx': picture } });
  assert.match((await refused.json()).error, /Rename assets\/shot 12:30\.png/);
  // A draft nothing uses may import the file: it does not stop a build, or hide what stopped one.
  const draft = join(root, '../web/src/Draft.jsx');
  await writeFile(draft, picture);
  assert.match((await fx.call('workspace.build', { id })).artifact.html, /Working with stray assets/);
  const edited = await fx.call('workspace.read_source', { id });
  const broken = await fx.request('workspace.write_files', { id, revision: edited.revision, files: { 'web/src/main.jsx': 'const = ;' } });
  assert.doesNotMatch((await broken.json()).error, /Rename/);
  await rm(draft);
  await writeFile(join(root, '../web/src/main.jsx'), picture);
  for (const tool of ['workspace.build', 'shipping.download']) {
    const response = await fx.request(tool, { id });
    const result = await response.json();
    assert.match(result.error, /Rename assets\/shot 12:30\.png/);
  }
});

test('ZIP and GitHub planning refuse omitted dependencies and respect included winners', { timeout: 120_000 }, async t => {
  const { fx, id, github } = await fixture(t);
  github.folder = 'jenzi-' + id;
  await fx.call('shipping.credential_save', { id, providerId: 'github', repository: repo });
  const { revision } = await fx.call('workspace.read_source', { id });
  await fx.call('workspace.write_files', { id, revision, files: entry('Review imports') });
  const root = join(fx.profile, id, 'files');
  const token = 'ghp_' + 'A'.repeat(36);
  const secretModule = 'export default ' + JSON.stringify(token) + ';';
  const main = 'web/src/main.jsx';
  const index = 'web/index.html';
  const html = await readFile(join(root, index), 'utf8');
  const cases = [
    { label: 'exact', omitted: 'assets/100%.png', specifier: '../../assets/100%.png' },
    { label: 'extensionless', omitted: 'core/api.js', specifier: '../../core/api' },
    { label: 'directory index', omitted: 'core/api/index.js', specifier: '../../core/api' },
    { label: 'HTML script', omitted: main, markup: '<script type="module" src="/src/main.jsx"></script>' },
    { label: 'HTML stylesheet', omitted: 'web/src/style.css', markup: '<link href="./src/style.css?theme=dark" rel="stylesheet">' },
    { label: 'included exact match', omitted: 'core/api.js', specifier: '../../core/api.json',
      included: { 'core/api.json': '{"ready":true}' } },
    { label: 'included extension winner', omitted: 'core/api.jsx', specifier: '../../core/api',
      included: { 'core/api.js': 'export default true;' } },
  ];
  for (const scenario of cases) await t.test(scenario.label, async () => {
    const { omitted, specifier, markup, included } = scenario;
    await writeFile(join(root, index), markup ?? html);
    await writeFile(join(root, main), specifier
      ? `import value from ${JSON.stringify(specifier)}; document.body.textContent = value;`
      : 'document.body.textContent = "Ready";');
    const content = omitted.endsWith('.css') ? '/* ' + token + ' */' : secretModule;
    const changed = { [omitted]: content, ...included };
    for (const [path, text] of Object.entries(changed)) {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), text);
    }
    try {
      const results = [
        await fx.request('shipping.download', { id }),
        await fx.request('shipping.push_plan', { id, repo, windowId: randomUUID() }),
      ];
      for (const result of results) {
        const body = await result.json();
        if (included) {
          assert.equal(result.status, 200, JSON.stringify(body));
          assert.ok(body.skipped.some(file => file.path === omitted));
        } else {
          assert.equal(result.status, 400, JSON.stringify(body));
          assert.ok(body.error.includes('Rename ' + omitted), body.error);
        }
      }
      assert.deepEqual(github.writes(), []);
    } finally {
      for (const path of Object.keys(changed)) if (path !== main) await rm(join(root, path));
    }
  });
});
