import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import expoCatalog from '@jenzi/preview/expo-catalog' with { type: 'json' };
import { withCodeChecks } from '../server/app-code-checks.ts';
import { expoFacesFiles } from '../server/starter.ts';
import { registryFixture, name as cleanPackage, version as cleanVersion, withForeignDependency } from './package-registry-fixture.mjs';
import { bindExpoBuild } from '../server/composition/slices/expo-build.ts';
import { createFakeEas, prepareFakeEasApp } from './fixtures/fake-eas.mjs';

// The production staging path runs npm, so serve the starter's SDK packages and the
// selected additions from the same fixture registry used by workspace.add_package tests.
function expoBuildRegistry(t, additions) {
  const { dependencies, devDependencies } = JSON.parse(withCodeChecks(expoFacesFiles)['package.json']);
  const pins = { ...dependencies, ...devDependencies, 'expo-dev-client': '1.0.0', ...additions };
  return registryFixture(t, { packages: Object.entries(pins).map(([name, spec]) =>
    ({ name, version: spec.replace(/^~/, '') })) });
}

async function stagedInstall({ cwd, env }) {
  const root = env.EAS_PROJECT_ROOT;
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const phone = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
  assert.deepEqual(manifest.workspaces, ['mobile']);
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
  assert.deepEqual(lock.packages.mobile.dependencies, phone.dependencies);
  return { root: manifest.dependencies, phone: phone.dependencies, packages: lock.packages };
}

for (const delegated of [false, true]) {
  test((delegated ? 'assistant' : 'owner') + ' build checks and stages the app’s approved package pins', { timeout: 90_000 }, async t => {
    await expoBuildRegistry(t, { 'fixture-helper': '1.2.3' });
    const fake = createFakeEas();
    const staged = [];
    const easRunner = async (args, options) => {
      if (args[0] === 'build') staged.push(await stagedInstall(options));
      return fake.run(args, options);
    };
    const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner } });
    const { id } = await f.call('apps.create', { name: 'Build pins', platform: 'expo', phoneStarter: true });
    const dir = join(f.profile, id);
    const read = () => f.call('workspace.read_source', { id });
    const starter = await read();
    await prepareFakeEasApp({ profile: f.profile, id });
    // Exercise readiness independently of staging. Only the delegated fixture needs the app pin to supply the client.
    if (delegated) await writeFile(join(dir, 'files/mobile/package.json'), starter.files['mobile/package.json']);
    const dependencies = { 'fixture-helper': '1.2.3', ...delegated && { 'expo-dev-client': '1.0.0' } };
    await mkdir(join(dir, 'deps'), { recursive: true });
    await writeFile(join(dir, 'deps/package.json'), JSON.stringify({ private: true, dependencies }));
    await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
    const before = await read();
    if (delegated) {
      const step = { toolId: 'expo.dev_build', input: {} };
      const turn = await f.turn([step], id, { onApproval: () => {
        assert.deepEqual(fake.calls, []);
        return 'approve';
      } });
      assert.equal(turn.approvals, 1);
      assert.equal(toolOutput(turn.results[0], step.toolId).buildId, 'fixture-build-1');
    } else {
      const page = await f.page('/expo?app=' + id);
      await page.getByRole('tab', { name: 'Development builds' }).click();
      await page.getByRole('button', { name: 'Start cloud build' }).click();
      assert.deepEqual(fake.calls, []);
      const reply = page.waitForResponse(res => res.url().endsWith('/api/tools/call') &&
        res.request().postDataJSON()?.tool === 'expo.dev_build');
      await page.getByRole('dialog').getByRole('button', { name: 'Start build' }).click();
      const response = await reply;
      assert.equal(response.status(), 200, await response.text());
    }
    assert.equal(staged.length, 1);
    const [install] = staged;
    assert.equal(install.root['fixture-helper'], '1.2.3');
    assert.equal(install.phone?.['fixture-helper'], undefined);
    assert.equal((delegated ? install.root : install.phone)['expo-dev-client'], '1.0.0');
    assert.equal(install.packages['node_modules/fixture-helper'].version, '1.2.3');
    assert.equal(install.packages['node_modules/expo-dev-client'].version, '1.0.0');
    assert.deepEqual(await read(), before);
  });
}

test('the Expo page starts a cloud build only after the owner confirms, and says what is missing', { timeout: 120_000 }, async t => {
  const fake = createFakeEas();
  const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner: fake.run } });
  const { id } = await f.call('apps.create', { name: 'Cloud', platform: 'expo' });
  assert.deepEqual((await f.call('workspace.read_source', { id })).files, {}, 'The planning app must still be blank');
  const page = await f.page('/expo?app=' + id);
  page.setDefaultTimeout(15_000);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an Expo cloud build?' });
  await dialog.getByText(/build quota/).waitFor();
  const suggestion = dialog.getByText('Want tests before you build? (unit, integration, e2e)', { exact: true });
  await suggestion.waitFor();
  await dialog.getByText(/Builds used this month.*0/).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Cancel', exact: true }).count(), 1);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await dialog.count(), 0, 'Cancel closes the card without starting anything');
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  await dialog.waitFor();
  assert.equal(await suggestion.count(), 0);
  const refusal = page.waitForResponse(response => response.url().endsWith('/api/tools/call') &&
    response.request().postDataJSON()?.tool === 'expo.dev_build');
  await page.getByRole('dialog').getByRole('button', { name: 'Start build' }).click();
  // The fixture app has no android package and no Expo token, so nothing may start. The refusal names the fix.
  const response = await refusal;
  assert.equal(response.status(), 400);
  const { error } = await response.json();
  assert.match(error, /save.*mobile app.*expo\.android\.package.*mobile\/app\.json/i);
  assert.doesNotMatch(error, /apps\.add_face/);
  const alert = page.getByRole('alert').filter({ hasText: /android\.package|expo-dev-client|Secrets page/ });
  await alert.waitFor();
  assert.equal(await alert.innerText(), error);
  assert.deepEqual(await f.call('expo.dev_build_status', { id }), { started: false });
  assert.deepEqual(fake.calls, []);

  // The form's starter already has mobile/app.json. The first missing setting is the package name.
  const starter = await f.call('apps.create', { name: 'Cloud starter', platform: 'expo', phoneStarter: true });
  await page.goto(f.url + '/expo?app=' + starter.id);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  await dialog.getByRole('button', { name: 'Start build' }).click();
  await page.getByRole('alert').filter({ hasText: /^Set expo\.android\.package in mobile\/app\.json/ }).waitFor();
  assert.deepEqual(await f.call('expo.dev_build_status', { id: starter.id }), { started: false });
  assert.deepEqual(fake.calls, []);
  await page.close();
});

test('a raw or agent-supplied call cannot start a cloud build without an admitted owner session', { timeout: 60_000 }, async t => {
  const fake = createFakeEas();
  const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner: fake.run } });
  const { id } = await f.call('apps.create', { name: 'Cloud', platform: 'expo' });
  // shellTools.request always supplies same-origin window metadata. Omit it here to exercise the actual guard.
  const request = headers => fetch(f.url + '/api/tools/call', { method: 'POST',
    headers: { origin: f.url, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ tool: 'expo.dev_build', input: { id } }) });
  assert.equal((await request(f.sessionHeaders())).status, 403);
  assert.equal((await request({ ...f.sessionHeaders(), 'sec-fetch-site': 'same-origin', authorization: 'Bearer fixture-untrusted' })).status, 403);
  await f.call('settings.local_access.set', { mode: 'locked' });
  assert.equal((await request({ 'sec-fetch-site': 'same-origin' })).status, 403);
  assert.deepEqual(fake.calls, []);
});

test('the Expo page and delegated build share approval counts and the fake runner uploads core with mobile', { timeout: 120_000 }, async t => {
  const fake = createFakeEas();
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true, shellOptions: { easRunner: fake.run } });
  const { id } = await f.call('apps.create', { name: 'Expo build', platform: 'linked' });
  await prepareFakeEasApp({ profile: f.profile, id });
  await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  const page = await browserTab(f, '/expo?app=' + id);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  const ask = page.getByRole('button', { name: 'Start cloud build' });
  const dialog = page.getByRole('dialog', { name: 'Start an Expo cloud build?' });
  await ask.click();
  await dialog.getByText(/Builds used this month.*0/).waitFor();
  assert.deepEqual(fake.calls, []);
  const [startRequest] = await Promise.all([
    page.waitForRequest(r => r.url() === f.url + '/api/tools/call' && r.postDataJSON()?.tool === 'expo.dev_build'),
    dialog.getByRole('button', { name: 'Start build' }).click(),
  ]);
  await assertBrowserRequest(startRequest);
  await page.getByRole('link', { name: 'Open the build on Expo' }).waitFor();
  const starts = () => fake.calls.filter(call => call.args[0] === 'build');
  assert.equal(starts().length, 1);
  assert.equal(starts()[0].hasCore, true);
  assert.equal(starts()[0].cwd, starts()[0].projectRoot + '/mobile');
  await ask.click();
  await dialog.getByText(/Builds used this month.*1/).waitFor();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const start = { toolId: 'expo.dev_build', input: {} };
  const status = { toolId: 'expo.dev_build_status', input: {}, read: true };
  const denied = await f.turn([start], id, { onApproval: () => 'deny' });
  assert.equal(denied.approvals, 1);
  assert.equal(starts().length, 1);
  const approved = await f.turn([start, status], id, { onApproval: ({ html }) => {
    assert.match(html, /Builds used this month/);
    assert.match(html, /1 in this Jenzi profile/);
    assert.equal(starts().length, 1);
    return 'approve';
  } });
  assert.equal(approved.approvals, 1);
  assert.equal(starts().length, 2);
  const built = toolOutput(approved.results[0], start.toolId);
  const checked = toolOutput(approved.results[1], status.toolId);
  assert.equal(built.buildId, 'fixture-build-2');
  assert.equal(checked.buildId, built.buildId);
  assert.equal(checked.status, 'FINISHED');
  assert.doesNotMatch(JSON.stringify(approved), /expo-fixture-no-egress/);
  proveTool(t, start.toolId, 'workspace');
  proveTool(t, status.toolId, 'workspace');
});

test('a paid-build approval cannot launch Expo after the reviewed source changes', { timeout: 90_000 }, async t => {
  const fake = createFakeEas();
  const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner: fake.run } });
  const { id } = await f.call('apps.create', { name: 'Stale Expo review', platform: 'linked' });
  await prepareFakeEasApp({ profile: f.profile, id });
  await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  const path = 'mobile/app.json';
  const step = { toolId: 'expo.dev_build', input: {} };
  const before = await f.call('workspace.read_source', { id });
  const config = JSON.parse(before.files[path]);
  config.expo.name = 'Changed during Expo review';
  const result = await f.turn([step], id, { onApproval: async ({ html }) => {
    assert.match(html, /Start an Expo cloud build/);
    assert.deepEqual(fake.calls, []);
    await f.call('workspace.save_file', { id, path, revision: before.revision, content: JSON.stringify(config) });
    return 'approve';
  } });
  assert.equal(result.approvals, 1);
  assert.equal(result.results[0].isError, true);
  assert.match(JSON.stringify(result.results[0]), /Source changed/);
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(await f.call('expo.dev_build_status', { id }), { started: false });
});

test('a lost Expo receipt blocks delegated retries until the owner checks Expo and confirms a fresh launch', { timeout: 120_000 }, async t => {
  const fake = createFakeEas();
  let launches = 0;
  const easRunner = async (args, options) => {
    if (args[0] === 'build' && ++launches === 1) return { ok: true, stdout: '', stderr: '' };
    return fake.run(args, options);
  };
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true, shellOptions: { easRunner } });
  const { id } = await f.call('apps.create', { name: 'Lost receipt', platform: 'linked' });
  await prepareFakeEasApp({ profile: f.profile, id });
  await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  const attempt = () => f.turn([{ toolId: 'expo.dev_build', input: {} }], id, { onApproval: () => 'approve' });
  assert.match(JSON.stringify((await attempt()).results[0]), /did not report/);
  assert.match(JSON.stringify((await attempt()).results[0]), /check expo.dev/i);
  assert.equal(launches, 1);
  const page = await f.page('/expo?app=' + id);
  await page.getByRole('tab', { name: 'Development builds' }).click();
  await page.getByRole('button', { name: 'Start cloud build' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an Expo cloud build?' });
  const submit = dialog.getByRole('button', { name: 'Start build' });
  assert.equal(await submit.isDisabled(), true);
  await dialog.getByRole('switch', { name: /I checked expo.dev/ }).click();
  await submit.click();
  await page.getByRole('link', { name: 'Open the build on Expo' }).waitFor();
  assert.equal(launches, 2);
});

test('a cloud build declares the shared phone packages the app imports', { timeout: 90_000 }, async t => {
  await expoBuildRegistry(t, { 'expo-camera': expoCatalog['expo-camera'] });
  const fake = createFakeEas();
  const staged = [];
  const easRunner = async (args, options) => {
    if (args[0] === 'build') staged.push(await stagedInstall(options));
    return fake.run(args, options);
  };
  const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner } });
  const { id } = await f.call('apps.create', { name: 'Shared pins', platform: 'expo', phoneStarter: true });
  await prepareFakeEasApp({ profile: f.profile, id });
  await writeFile(join(f.profile, id, 'files/mobile/src/App.tsx'),
    "import 'expo-camera';\nexport default function App() { return null; }\n");
  await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  const step = { toolId: 'expo.dev_build', input: {} };
  const turn = await f.turn([step], id, { onApproval: () => 'approve' });
  assert.equal(toolOutput(turn.results[0], step.toolId).buildId, 'fixture-build-1');
  assert.equal(staged.length, 1);
  assert.equal(staged[0].root['expo-camera'], expoCatalog['expo-camera']);
  assert.equal(staged[0].packages['node_modules/expo-camera'].version, expoCatalog['expo-camera'].replace(/^~/, ''));
});

test('a linked cloud build stages the approved pin and the phone SDK packages together', { timeout: 90_000 }, async t => {
  await expoBuildRegistry(t, { 'lucide-react': '0.500.0', 'expo-camera': expoCatalog['expo-camera'],
    'expo-dev-client': expoCatalog['expo-dev-client'] });
  const fake = createFakeEas();
  const staged = [];
  const easRunner = async (args, options) => {
    if (args[0] === 'build') staged.push(await stagedInstall(options));
    return fake.run(args, options);
  };
  const f = await actionFixture(t, { sandbox: true, shellOptions: { easRunner } });
  const { id } = await f.call('apps.create', { name: 'Linked phone dependencies', platform: 'linked' });
  const app = join(f.profile, id);
  const starter = await f.call('workspace.read_source', { id });
  await prepareFakeEasApp({ profile: f.profile, id });
  await writeFile(join(app, 'files/mobile/package.json'), starter.files['mobile/package.json']);
  const { dependencies } = JSON.parse(expoFacesFiles['package.json']);
  await writeFile(join(app, 'files/package.json'), JSON.stringify({
    name: 'linked-cloud-fixture', dependencies: { ...dependencies, 'lucide-react': '0.468.0' },
  }));
  await rm(join(app, 'files/package-lock.json'));
  await writeFile(join(app, 'files/mobile/src/App.tsx'), "import 'expo-camera'; export default function App() { return null; }");
  await mkdir(join(app, 'deps'), { recursive: true });
  await writeFile(join(app, 'deps/package.json'), '{"dependencies":{"lucide-react":"0.500.0"}}');
  await f.call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'expo-fixture-no-egress' });
  const step = { toolId: 'expo.dev_build', input: {} };
  const turn = await f.turn([step], id, { onApproval: () => 'approve' });
  assert.equal(toolOutput(turn.results[0], step.toolId).buildId, 'fixture-build-1');
  const [install] = staged;
  assert.equal(install.root['lucide-react'], '0.500.0');
  assert.equal(install.packages['node_modules/lucide-react'].version, '0.500.0');
  assert.deepEqual(install.phone, { 'expo-camera': expoCatalog['expo-camera'], 'expo-dev-client': expoCatalog['expo-dev-client'] });
});

test('checks only the cloud dependencies added by Jenzi before running EAS', async t => {
  await registryFixture(t, { foreign: true, packages: [{ name: 'expo-dev-client', version: '1.0.0' }] });
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-cloud-lock-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const fake = createFakeEas();
  const service = bindExpoBuild({ dataDir, secrets: { openWellKnown: async () => 'fixture-token' }, run: fake.run });
  const files = {
    'package.json': '{"name":"cloud-lock-fixture","private":true}',
    'mobile/package.json': '{"name":"phone-fixture","dependencies":{"expo-dev-client":"1.0.0"}}',
    'mobile/app.json': '{"expo":{"android":{"package":"com.example.lock"}}}',
    'core/model.ts': 'export const model = 1;',
  };
  const start = { id: 'fixture', files, signal: new AbortController().signal };
  await assert.rejects(service.start({ ...start, packages: { [withForeignDependency]: cleanVersion } }), /approved registry/);
  assert.deepEqual(fake.calls, []);
  const owner = { ...files, 'package.json': JSON.stringify({ name: 'cloud-lock-fixture', private: true,
    dependencies: { [withForeignDependency]: cleanVersion } }) };
  const receipt = await service.start({ ...start, files: owner, packages: { [cleanPackage]: cleanVersion } });
  assert.equal(receipt.buildId, 'fixture-build-1');
});

test('makes a missing linked cloud lock even without package additions', async t => {
  await registryFixture(t, { packages: [{ name: 'expo-dev-client', version: '1.0.0' }] });
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-required-cloud-lock-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const fake = createFakeEas();
  const service = bindExpoBuild({ dataDir, secrets: { openWellKnown: async () => 'fixture-token' }, run: async (args, options) => {
    const staged = await stagedInstall(options);
    assert.equal(staged.packages['node_modules/expo-dev-client'].version, '1.0.0');
    return fake.run(args, options);
  } });
  const files = {
    'package.json': '{"name":"missing-lock-fixture","private":true}',
    'mobile/package.json': '{"name":"phone-fixture","dependencies":{"expo-dev-client":"1.0.0"}}',
    'mobile/app.json': '{"expo":{"android":{"package":"com.example.lock"}}}',
    'core/model.ts': 'export const model = 1;',
  };
  const result = await service.start({ id: 'fixture', linked: true, files, signal: new AbortController().signal });
  assert.equal(result.buildId, 'fixture-build-1');
});
