import assert from 'node:assert/strict';
import { addItem, currentWeb } from './journey.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { assertPlainExpoUrl, assertQrPort, nativeHeaders, openManifest, readQr } from '../../apps/shell/e2e/phone-preview.mjs';
import { checkGuidance } from './guidance.mjs';
import { repairAction } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';

const entry = 'web/src/main.jsx';
const source = `import React from 'react';
import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')).render(<h1 style={{color: '#113355'}}>Morning Notes</h1>);
`;
const web = page => page.frameLocator('iframe[title="React app preview"]');
const workspace = (url, id) => url + '/workspace?app=' + id;

export async function prepare({ page, call, url }, seed) {
  if (!seed) {
    await page.goto(url + '/agent-chat');
    return;
  }
  const { id } = await call('apps.create', { name: 'Disposable ' + seed, platform: seed === 'linked' ? 'linked' : 'react' });
  const read = () => call('workspace.read_source', { id });
  if (seed !== 'linked') {
    await call('workspace.write_files', { id, revision: (await read()).revision, files: { [entry]: source } });
  }
  await page.goto(workspace(url, id));
  if (seed === 'broken') {
    // Editor saves admit broken code. A normal workspace.write_files would reject it.
    await web(page).getByRole('heading', { name: 'Morning Notes' }).waitFor();
    await call('workspace.save_file', { id, path: entry, revision: (await read()).revision,
      content: source.replace('</h1>);', '</h1>);)') });
    await repairAction(page).waitFor();
  }
  return { id, ...await read() };
}

async function checkBundle(qr, platform) {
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

export async function checkCase({ page, call, profile, url, item, scratch, before, turns, snapshots = [], result }) {
  const apps = await call('apps.list', {});
  const checks = item.checks;
  if (checks.includes('no-apps')) assert.deepEqual(apps, []);
  else assert.equal(apps.length, 1, 'Expected exactly one app');
  const app = apps[0];
  if (before) assert.equal(app.id, before.id);
  const id = app?.id;
  const after = id && await call('workspace.read_source', { id });
  const root = id && join(profile, id, 'files');
  const file = path => readFile(join(root, path), 'utf8');
  let frame, qr;
  for (const check of checks) {
    switch (check) {
      case 'trace': // Checked for every turn by sendTurn.
      case 'no-apps': break;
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
        if (snapshots.length || item.turns[0].repair) {
          frame = await currentWeb(page, app, after);
          break;
        }
        await page.goto(workspace(url, id));
        if (app.platform === 'linked') {
          assert.equal((await page.request.get(view.artifact.webUrl)).status(), 200);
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
      case 'repaired-heading':
        await frame.getByRole('heading', { name: 'Morning Notes', exact: true }).waitFor();
        break;
      case 'pinned-guidance':
        await checkGuidance({ turns, scratch, after, result });
        break;
      case 'shared-rule':
        await checkSharedRule({ before, after, turns, frame });
        break;
      case 'twin-tasks':
        await frame.getByRole('heading', { name: 'Twin Tasks', exact: true }).waitFor();
        break;
      case 'ios-bundle':
      case 'android-bundle':
        if (!qr) {
          if (app.platform === 'linked') await page.getByRole('tab', { name: 'Phone', exact: true }).click();
          else await page.goto(workspace(url, id));
          qr = await readQr(page, 180_000);
          assertPlainExpoUrl(qr);
          assertQrPort(qr);
          assert.ok(Object.values(networkInterfaces()).flat().some(addr => addr.address === qr.hostname && !addr.internal));
        }
        result.evidence.push(await checkBundle(qr, check.split('-')[0]));
        break;
      default: assert.fail('Unknown check ' + check);
    }
    result.checked.push(check);
  }
}
