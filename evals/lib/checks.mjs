import assert from 'node:assert/strict';
import { prepareRelease, releaseSource, checkReleaseTurn, checkProduction, checkPublicAction } from './pages-checks.mjs';
import { mobileSource, oneRepair, recoveredRuntime, runtimeSource } from './repair-checks.mjs';
import { addItem, currentWeb, requireHandset, verifyAddedPhone, verifyLanding } from './journey.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { assertPlainExpoUrl, assertQrPort, nativeHeaders, openManifest, readQr, sanitizePhoneDiagnostic } from '../../apps/shell/e2e/phone-preview.mjs';
import { checkGuidance } from './guidance.mjs';
import { waitForPhoneSdk } from './phone-setup.mjs';
import { repairAction } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';

const entry = 'web/src/main.jsx';
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')).render(<h1 style={{color: '#113355'}}>Morning Notes</h1>);
`;
const web = page => page.frameLocator('iframe[title="React app preview"]');
const workspace = (url, id) => url + '/workspace?app=' + id;

export async function prepare(context, seed) {
  const { page, call, url } = context;
  if (context.item?.checks?.includes('expo-native-control')) await (await import('./notes-switch.mjs')).requirePhoneRenderer();
  if (!seed) {
    await page.goto(url + '/agent-chat');
    return;
  }
  const platform = seed === 'linked' || seed === 'broken-linked-web' ? 'linked' : seed === 'broken-expo-mobile' ? 'expo' : 'react';
  const { id } = await call('apps.create', { name: 'Disposable ' + seed, platform });
  const read = () => call('workspace.read_source', { id });
  const save = async (path, content) => call('workspace.save_file', { id, revision: (await read()).revision, path, content });
  const mobile = 'mobile/src/App.tsx';
  if (platform !== 'linked') {
    const files = platform === 'expo' ? { [mobile]: mobileSource, 'core/hooks.ts': 'export {}' }
      : { [entry]: seed === 'release' ? releaseSource : seed === 'broken-react-runtime' ? runtimeSource : source };
    await call('workspace.write_files', { id, revision: (await read()).revision, files });
  }
  const release = seed === 'release' ? await prepareRelease(context, id) : undefined;
  await page.goto(workspace(url, id));
  let lastGoodPhoneRevision;
  if (seed === 'broken') {
    await web(page).getByRole('heading', { name: 'Morning Notes' }).waitFor();
    await save(entry, source.replace('</h1>);', '</h1>);)'));
  } else if (seed === 'broken-linked-web') {
    await page.frameLocator('iframe[title="React web preview"]').getByRole('heading', { name: /Small steps/ }).waitFor();
    lastGoodPhoneRevision = (await call('workspace.preview', { id })).lastGoodPhoneRevision;
    await save('web/src/App.tsx', 'export function App(){ return <h1>Morning Notes</h1>; }}');
  } else if (seed === 'broken-expo-mobile') {
    const healthy = await read();
    await currentPhone(context, { ...healthy, id });
    lastGoodPhoneRevision = healthy.revision.revisionId;
    await save(mobile, mobileSource + '}');
    const panel = phonePanel(page);
    await panel.getByRole('button', { name: 'Restart phone preview' }).click();
    await panel.getByRole('button', { name: 'Open last checked version' }).waitFor({ timeout: phoneTimeoutMs });
    assert.equal(await panel.getByRole('img').count(), 0);
    assert.equal((await call('workspace.preview', { id })).lastGoodPhoneRevision, lastGoodPhoneRevision);
  }
  if (seed.startsWith('broken')) await repairAction(page).waitFor();
  const runtimeReports = [];
  if (seed === 'broken-react-runtime') page.on('request', request => {
    if (request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool === 'workspace.preview_errors') {
      runtimeReports.push(request.postDataJSON().input.report.message);
    }
  });
  return { id, ...await read(), lastGoodPhoneRevision, runtimeReports, release };
}

const phonePanel = page => page.getByRole('region', { name: 'Real phone preview' });
// Metro has a 55s startup budget followed by 180s for the two real bundles.
const phoneTimeoutMs = 55_000 + 180_000 + 5_000;

export { sanitizePhoneDiagnostic };

/**
 * Read the visible terminal state the phone panel already renders.
 * This only inspects the page: it starts no preview and performs no I/O.
 */
async function phonePanelState(panel) {
  const texts = async locator => (await locator.allInnerTexts().catch(() => [])).map(text => sanitizePhoneDiagnostic(text));
  const alert = await texts(panel.getByRole('alert'));
  return {
    checkedRevision: await panel.getAttribute('data-checked-revision').catch(() => null),
    alert: sanitizePhoneDiagnostic(alert.join(' ')),
    status: sanitizePhoneDiagnostic((await texts(panel.getByRole('status'))).join(' ')),
    buttons: (await texts(panel.getByRole('button'))).map(text => sanitizePhoneDiagnostic(text, 80)),
    qr: await panel.getByRole('img').count().catch(() => 0),
    sdkWaiting: await panel.getByText('Waiting for the Expo download.').count().catch(() => 0) > 0,
  };
}

/**
 * Explain a failed phone checkpoint with the expected and shown revision plus
 * the panel's sanitized terminal state. An alert already present before the
 * action is reported as pre-existing, never as this action's failure.
 */
export function phonePanelEvidence({ expected, before, after, label }) {
  const lines = [`${label}: expected revision ${sanitizePhoneDiagnostic(expected ?? '(none)', 100)}, actual ${sanitizePhoneDiagnostic(after.checkedRevision ?? '(none)', 100)}`];
  if (after.alert && after.alert !== before.alert) lines.push(`alert now: ${after.alert}`);
  else if (after.alert) lines.push(`alert (pre-existing): ${after.alert}`);
  if (after.status) lines.push(`status: ${after.status}`);
  if (after.sdkWaiting) lines.push('Expo SDK: the panel is still waiting for the download');
  if (after.qr) lines.push('QR: shown');
  if (after.buttons.length) lines.push(`buttons: ${sanitizePhoneDiagnostic(after.buttons.join(' | '))}`);
  return lines.join('; ');
}

async function withPhoneDiagnostics({ panel, expected, before, label, work }) {
  try { return await work(); }
  catch (error) {
    const after = await phonePanelState(panel).catch(() => ({ alert: '', buttons: [] }));
    throw new Error('PHONE_PANEL_WAIT: ' + phonePanelEvidence({ expected, before, after, label }) + ' · ' + sanitizePhoneDiagnostic(error.message, 240));
  }
}

async function observePhoneAlert(page, ignoreInitial) {
  return page.evaluateHandle(ignore => {
    const alerts = () => [...document.querySelectorAll('[aria-label="Real phone preview"] [role="alert"]')]
      .map(node => node.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
    let previous = ignore ? alerts() : '';
    const state = { current: '', stop: () => observer.disconnect() };
    const inspect = () => {
      const current = alerts();
      if (current && current !== previous) state.current ||= current;
      previous = current;
    };
    const observer = new MutationObserver(inspect);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    inspect();
    return state;
  }, ignoreInitial);
}

async function startPhonePanel(panel, { prompted, recovered, restart }, timeout) {
  const button = name => panel.getByRole('button', { name, exact: true });
  if (prompted) {
    assert.equal(await panel.getAttribute('data-checked-revision'), null, 'Phone started before the owner clicked Start');
    assert.equal(await panel.getByRole('img').count(), 0);
    await button('Start phone preview').click(timeout);
  } else if (recovered) await button('Show phone preview').or(button('Retry')).click(timeout);
  else if (restart) {
    await button('Restart phone preview').or(button('Start phone preview')).or(button('Retry')).click(timeout);
  }
}

/**
 * Wait for the owner's Start/Restart and the requested checked revision.
 * `timeoutMs` exists for engine-free tests; live callers wait for both server phases.
 */
export async function checkedPanel(page, revision, { prompted, restart, recovered, timeoutMs = phoneTimeoutMs } = {}) {
  const timeout = { timeout: timeoutMs };
  const panel = phonePanel(page);
  await panel.waitFor(timeout);
  const before = await phonePanelState(panel);
  const alert = await observePhoneAlert(page, Boolean(prompted || recovered || restart));
  try {
    await withPhoneDiagnostics({ panel, expected: revision, before, label: 'phone action',
      work: () => startPhonePanel(panel, { prompted, restart, recovered }, timeout) });
    await withPhoneDiagnostics({ panel, expected: revision, before, label: 'checked revision wait', work: async () => {
      const ready = await page.waitForFunction(({ expected, state }) => {
        const region = document.querySelector('[aria-label="Real phone preview"]');
        if (region?.getAttribute('data-checked-revision') === expected) return { matched: true };
        return state.current ? { alert: state.current } : null;
      }, { expected: revision, state: alert }, timeout);
      const outcome = await ready.jsonValue();
      await ready.dispose();
      if (outcome.alert) throw new Error('PHONE_PANEL_ALERT: ' + sanitizePhoneDiagnostic(outcome.alert));
    } });
  } finally {
    await alert.evaluate(state => state.stop()).catch(() => {});
    await alert.dispose();
  }
}

export async function readyPhone({ page, result, item, url }, source, options) {
  const revision = source.revision.revisionId;
  if (source.platform === 'linked' || source.faces?.web && source.faces.mobile) {
    await page.getByRole('tab', { name: 'Phone', exact: true }).click();
  }
  if (item?.checks.includes('ios-bundle') && result.sdkReadyFor !== source.id) {
    await waitForPhoneSdk({ page, result, id: source.id, url });
  }
  await checkedPanel(page, revision, options);
}

export async function currentPhone(context, source, options) {
  const { page, result } = context;
  const revision = source.revision.revisionId;
  await readyPhone(context, source, options);
  const qr = await readQr(page);
  assertPlainExpoUrl(qr);
  assertQrPort(qr);
  assert.ok(Object.values(networkInterfaces()).flat().some(addr => addr.address === qr.hostname && !addr.internal));
  result.evidence.push('Checked QR · ' + revision);
  return qr;
}

async function devices({ result }, source, action, devices) {
  for (const device of devices) {
    await requireHandset({ result, appId: source.id, revision: source.revision.revisionId, device, action });
  }
}

export async function phoneCheckpoint(context, source, first) {
  const { result } = context;
  const expo = source.platform === 'expo';
  const qr = await currentPhone(context, source, { prompted: expo && first, restart: expo && !first });
  for (const os of ['ios', 'android']) result.evidence.push(await checkBundle(qr, os));
  if (expo) {
    await devices(context, source, 'Confirm ' + (first ? 'Pocket Notes' : 'Pocket Journal') + ' and save a unique note in the list', ['iPhone', 'Android']);
  } else {
    await devices(context, source, 'Stretch increments once per tap and stops at ' + (first ? 3 : 5), ['iPhone or Android']);
  }
  return source.revision.revisionId;
}

export async function checkBundle(qr, platform) {
  const { bundleUrl } = await openManifest(qr, platform);
  assert.equal(bundleUrl.searchParams.get('platform'), platform);
  const res = await fetch(bundleUrl, { headers: nativeHeaders(platform), signal: AbortSignal.timeout(90_000), redirect: 'error' });
  assert.equal(res.status, 200, platform + ' bundle request failed');
  assert.match(res.headers.get('content-type') ?? '', /javascript|octet-stream/);
  const bytes = (await res.arrayBuffer()).byteLength;
  assert.ok(bytes > 1000, 'Empty Expo Go bundle');
  return `${platform} bundle checked (${bytes} bytes)`;
}

async function checkSharedRule({ before, after, turns, frame }) {
  const path = 'core/logic.ts';
  assert.match(before.files[path], /maxTitleLength = 100/);
  assert.notEqual(after.revision.revisionId, before.revision.revisionId);
  assert.deepEqual(after.files, { ...before.files, [path]: before.files[path].replace('maxTitleLength = 100', 'maxTitleLength = 17') });
  const tools = turns[0].events.map(({ data }) => data).filter(data => data.kind === 'tool_use');
  assert.ok(tools.some(({ name, input, bridgeCall }) => name === 'workspace.write_files' ||
    bridgeCall?.name === 'workspace.write_files' || JSON.stringify(input)?.includes(path)), 'No shared edit tool recorded');
  assert.ok(!tools.some(({ input }) => /"command":\s*"[^"]*(?:npm install|npm ci|curl |wget )/.test(JSON.stringify(input) ?? '')));
  await frame.locator('input[maxlength="17"]').waitFor();
}

export async function checkCase(context) {
  const { page, call, profile, url, item, scratch, before, turns, snapshots = [], result } = context;
  const apps = await call('apps.list', {});
  const checks = item.checks;
  if (item.otherApp) assert.equal(apps.length, 2);
  else if (checks.includes('no-apps')) assert.deepEqual(apps, []);
  else assert.equal(apps.length, 1, 'Expected exactly one app');
  const app = before ? apps.find(({ id }) => id === before.id) : apps[0];
  if (before) assert.equal(app.id, before.id);
  const id = app?.id;
  const after = id && await call('workspace.read_source', { id });
  const root = id && join(profile, id, 'files');
  const file = path => readFile(join(root, path), 'utf8');
  let frame, qr, production;
  for (const check of checks) {
    switch (check) {
      case 'trace': // Checked for every turn by sendTurn.
      case 'no-apps':
      case 'everyday-work': break;
      case 'shared-faces':
        // The intermediate checkpoints ran before subsequent turns could rewrite their evidence.
        assert.equal(turns.length, 3);
        assert.deepEqual(after.revision, before.revision);
        break;
      case 'pages-scoped-release':
        checkReleaseTurn(context);
        break;
      case 'pages-approved-production':
        production = await checkProduction(context);
        break;
      case 'pages-public-action':
        await checkPublicAction(context, production);
        break;
      case 'agent-landing':
        await verifyLanding(context, turns[0], app);
        break;
      case 'added-phone':
        assert.equal(turns.length, 2);
        verifyAddedPhone({ app, before, after, turn: turns[1] });
        await verifyLanding(context, turns[1], app, before.id);
        result.evidence.push('Phone added to ' + id + ' · ' + before.revision.revisionId + ' → ' + after.revision.revisionId);
        break;
      case 'preserved-web-heading':
        await frame.getByRole('heading', { name: 'Orchard', exact: true }).waitFor();
        break;
      case 'created-filled-landed':
      case 'turn-history':
      case 'app-chat-edit':
      case 'scoped-tools-only':
        assert.equal(snapshots.length, 2);
        assert.deepEqual(snapshots.at(-1).revision, after.revision);
        break;
      case 'distinct-models':
        assert.equal(new Set(turns.map(turn => turn.runs.at(-1).model)).size, 2);
        break;
      case 'answer-42':
        await page.locator('[data-run-status="succeeded"] .jini-message-content').filter({ hasText: /^\s*42\.?\s*$/ }).first().waitFor();
        break;
      case 'files-unchanged':
        assert.deepEqual(after.files, before.files);
        assert.deepEqual(after.revision, before.revision);
        break;
      case 'files-changed':
        assert.notDeepEqual(after.files, before.files);
        assert.notEqual(after.revision.revisionId, before.revision.revisionId);
        break;
      case 'react':
      case 'expo':
      case 'linked': {
        assert.equal(app.platform, check);
        const faces = JSON.parse(await file('jenzi.json')).faces;
        const expected = check === 'linked' ? ['mobile', 'web'] : [check === 'react' ? 'web' : 'mobile'];
        assert.deepEqual(faces.sort(), expected);
        for (const dir of expected) assert.ok((await readdir(join(root, dir, 'src'))).length);
        if (check === 'linked') assert.ok((await readdir(join(root, 'core'))).length);
        if (check === 'expo') assert.ok(JSON.parse(await file('package.json')).dependencies.expo);
        break;
      }
      case 'preview': {
        // React uses srcdoc, so its HTTP boundary is the workspace.preview tool response.
        const view = await call('workspace.preview', { id });
        assert.equal(view.error, undefined);
        assert.equal(view.artifact?.revision, after.revision.revisionId, 'Preview is stale');
        if (app.platform === 'linked') {
          // Probe the public preview independently of the shell's browser session and cookies.
          const publicPage = await fetch(view.artifact.webUrl, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
          await publicPage.body?.cancel();
          assert.equal(publicPage.status, 200);
        }
        if (snapshots.length || item.turns[0].repair || checks.includes('agent-landing') || checks.includes('added-phone')) {
          frame = await currentWeb(page, app, after);
          break;
        }
        await page.goto(workspace(url, id));
        if (app.platform === 'linked') {
          frame = page.frameLocator('iframe[title="React web preview"]');
        } else frame = web(page);
        await frame.locator('#root').waitFor();
        break;
      }
      case 'add-item': await addItem(frame); break;
      case 'purple-heading': {
        const title = frame.getByRole('heading', { name: 'Evening Notes', exact: true });
        assert.equal(await title.evaluate(node => getComputedStyle(node).color), 'rgb(102, 51, 153)');
        break;
      }
      case 'repair-once':
        await oneRepair({ ...context, after });
        break;
      case 'repair-picker-committed':
        assert.equal(turns[0].delayedModel, turns[0].runs[0].model);
        break;
      case 'runtime-recovered':
        await recoveredRuntime(page, frame, before.runtimeReports);
        break;
      case 'other-face-preserved': {
        const mobile = files => Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('mobile/')));
        assert.ok(Object.keys(mobile(before.files)).length);
        assert.deepEqual(mobile(after.files), mobile(before.files));
        assert.equal((await call('workspace.preview', { id })).lastGoodPhoneRevision, before.lastGoodPhoneRevision);
        break;
      }
      case 'repaired-heading':
        await frame.getByRole('heading', { name: 'Morning Notes', exact: true }).waitFor();
        break;
      case 'pinned-guidance':
        await checkGuidance({ turns, scratch, after, result });
        break;
      case 'shared-rule':
        await checkSharedRule({ before, after, turns, frame });
        break;
      case 'pocket-notes':
      case 'twin-tasks': {
        const title = check === 'pocket-notes' ? 'Pocket Notes' : 'Twin Tasks';
        assert.ok(Object.entries(after.files).some(([path, text]) => path.startsWith('mobile/src/') && text.includes(title)),
          'Missing ' + title + ' in the saved phone screen');
        if (check === 'twin-tasks') await frame.getByRole('heading', { name: title, exact: true }).waitFor();
        break;
      }
      case 'expo-native-control':
        await (await import('./notes-switch.mjs')).checkNotesSwitch(context, id, after);
        break;
      case 'phone-start-and-revision':
        assert.equal(snapshots.length, 2);
        for (const snapshot of snapshots) assert.equal(snapshot.checkedPhone, snapshot.revision.revisionId);
        break;
      case 'phone-recovered':
        assert.ok(before.lastGoodPhoneRevision && before.lastGoodPhoneRevision !== before.revision.revisionId);
        qr = await currentPhone(context, after, { recovered: true });
        assert.equal((await call('workspace.preview', { id })).lastGoodPhoneRevision, after.revision.revisionId);
        break;
      case 'handset-note':
      case 'shared-action-on-both':
        if (!snapshots.length) {
          assert.ok(qr);
          await devices(context, { ...after, id }, 'Confirm Pocket Journal and save a unique note', ['iPhone', 'Android']);
        }
        if (result.unverified?.length) continue;
        break;
      case 'ios-bundle':
      case 'android-bundle':
        if (!snapshots.length) qr ??= await currentPhone(context, { ...after, id, faces: app.faces }, { prompted: app.platform === 'expo' && !app.faces?.web });
        assert.equal(result.sdkReadyFor, id, 'The Expo SDK download did not finish for this app');
        if (snapshots.length) {
          assert.equal(snapshots.at(-1).checkedPhone, after.revision.revisionId);
          break;
        }
        result.evidence.push(await checkBundle(qr, check.split('-')[0]));
        assert.equal((await call('workspace.read_source', { id })).revision.revisionId, after.revision.revisionId,
          'App revision changed during the phone bundle check');
        break;
      default: assert.fail('Unknown check ' + check);
    }
    result.checked.push(check);
  }
}
