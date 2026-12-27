import assert from 'node:assert/strict';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { followAppLink } from '../../apps/shell/e2e/fixtures/app-link.mjs';
import { appFaces } from '../../features/apps/src/contract.ts';

export function delegatedTools(turn) {
  const tools = turn.runs.flatMap(run => run.tools);
  const names = tools.filter(tool => !tool.is_error).map(tool => tool.name);
  const native = /^(?:bash|shell|exec_command|command_execution|apply_patch|write|edit|multiedit|file_change|unified_exec|write_stdin)$/i;
  for (const { name } of tools) assert.ok(!native.test(name), 'Unexpected native tool ' + name);
  for (const { data } of turn.events) {
    if (data?.kind === 'tool_use') assert.ok(!native.test(data.name) && !data.input?.command, 'Unexpected native command');
  }
  return names;
}

export function requireScopedTurn(turn, creating, { write = 'workspace.write_files' } = {}) {
  const names = delegatedTools(turn);
  for (const tool of creating ? ['apps.create', 'workspace.write_files', 'workspace.build', 'apps.open'] : [write]) {
    assert.ok(names.includes(tool), 'No successful delegated ' + tool);
  }
  assert.equal(names.filter(name => name === 'apps.create').length, Number(creating));
  return names;
}

export async function requireHandset({ result, appId, revision, device, action,
  interactive = process.env.JENZI_EVAL_HANDSETS === '1' && process.stdin.isTTY }) {
  const label = device + ' · ' + appId + ' · ' + revision + ' · ' + action;
  if (!interactive) {
    (result.unverified ??= []).push(label);
    return;
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question('Scan the current QR and verify ' + label + '. Type verified after performing the action, or press Return to skip. ');
    if (answer.trim() === 'verified') result.evidence.push('Owner verified · ' + label);
    else (result.unverified ??= []).push(label);
  } finally { terminal.close(); }
}

export async function addItem(frame) {
  const text = 'Buy pears ' + randomUUID().slice(0, 8);
  await frame.getByRole('textbox').first().fill(text);
  await frame.getByRole('button', { name: /^add$/i }).click();
  await frame.getByText(text, { exact: true }).first().waitFor();
}

async function stretch(frame, limit) {
  const button = frame.getByRole('button', { name: /^stretch$/i });
  for (let n = 1; n <= limit; n++) {
    await button.click();
    await frame.getByText(String(n), { exact: true }).first().waitFor();
  }
  if (await button.isEnabled()) await button.click();
  await frame.getByText(String(limit), { exact: true }).first().waitFor();
  assert.equal(await frame.getByText(String(limit + 1), { exact: true }).count(), 0);
}

export async function currentWeb(page, app, source) {
  if (app.platform === 'linked') await page.getByRole('tab', { name: 'Web', exact: true }).click();
  const surface = page.locator('.preview-render[data-revision="' + source.revision.revisionId + '"]');
  await surface.waitFor();
  const frame = surface.frameLocator('iframe');
  await frame.locator('#root').waitFor();
  return frame;
}

export async function verifyLanding({ page, result }, turn, { id, platform, faces }, expectedScope) {
  assert.equal(turn.input.id, expectedScope);
  const phoneOnly = faces ? faces.mobile && !faces.web : platform === 'expo';
  const route = '/workspace?app=' + id + '&tab=preview' + (phoneOnly ? '&phone=1' : '');
  await followAppLink(page, turn.events, turn.originalUrl, route);
  await page.getByRole('tabpanel', { name: 'Preview' }).waitFor();
  result.evidence.push('Eval clicked the assistant link and reached ' + route);
  if (platform === 'linked' || faces?.web && faces.mobile) {
    assert.equal(await page.getByRole('tab', { name: 'Web', exact: true }).getAttribute('aria-selected'), 'true');
  }
}

/** Capture a working web-only app before the next prompt can change its manifest or sources. */
export async function captureOriginalWeb(context, turn) {
  const apps = await context.call('apps.list', {});
  assert.equal(apps.length, 1);
  const [app] = apps;
  assert.equal(app.platform, 'react');
  assert.deepEqual(app.faces, { web: true, mobile: false });
  requireScopedTurn(turn, true);
  await verifyLanding(context, turn, app);
  const source = await context.call('workspace.read_source', { id: app.id });
  assert.match(source.files['core/title.ts'], /Orchard/);
  assert.ok(Object.entries(source.files).some(([path, text]) => path.startsWith('web/src/') && text.includes('core/title')));
  const web = await currentWeb(context.page, app, source);
  await web.getByRole('heading', { name: 'Orchard', exact: true }).waitFor();
  return { ...source, id: app.id };
}

/** A grown React app keeps its platform. Prove the new face from the manifest, saved files and tool trace. */
export function verifyAddedPhone({ app, before, after, turn }) {
  assert.equal(app.id, before.id, 'The phone face must belong to the same app');
  assert.equal(turn.input.id, before.id, 'The second turn must use the original app chat');
  const names = requireScopedTurn(turn, false, { write: 'apps.add_face' });
  assert.equal(names.filter(name => name === 'apps.add_face').length, 1);
  assert.equal(app.platform, before.platform);
  assert.notEqual(after.revision.revisionId, before.revision.revisionId, 'The phone face needs its own revision');
  assert.deepEqual(app.faces, { web: true, mobile: true });
  assert.deepEqual(appFaces(app.platform, after.files), app.faces);
  assert.ok(JSON.parse(after.files['package.json']).dependencies.expo);
  assert.match(after.files['mobile/src/App.tsx'], /from\s+['"]\.\.\/\.\.\/core\/title(?:\.ts)?['"]/);
  const preserved = files => Object.fromEntries(Object.entries(files).filter(([path]) => /^(web|core)\//.test(path)));
  assert.deepEqual(preserved(after.files), preserved(before.files), 'Adding a phone face rewrote web/ or core/');
}

// Follow the creation link once, then verify the edit in the existing Preview.
export async function checkpoint({ call, page, result }, turn, previous) {
  const apps = await call('apps.list', {});
  assert.equal(apps.length, 1);
  const [app] = apps;
  const { id, platform } = app;
  const first = !previous;
  assert.equal(turn.input.id, first ? undefined : previous.id);
  if (!first) assert.equal(id, previous.id);
  requireScopedTurn(turn, first);
  if (first) {
    await verifyLanding({ page, result }, turn, app);
  } else {
    assert.equal(page.url(), turn.originalUrl, 'The edit must leave the current Preview in place');
    assert.ok(!turn.events.some(e => e.kind === 'window' && ['navigate', 'history'].includes(e.data.type)),
      'The edit must not trigger navigation');
  }
  await page.getByRole('tabpanel', { name: 'Preview' }).waitFor();
  const source = await call('workspace.read_source', { id });
  assert.notEqual(source.revision.revisionId, previous?.revision.revisionId);
  const turns = await call('workspace.turns', { id });
  assert.equal(turns.length, first ? 1 : 2);
  const [edit] = turns;
  assert.ok(edit.changes.length && !edit.untrackedNativeEdit);
  for (const change of edit.changes) {
    assert.ok(!change.unverified && !change.interleaved);
    assert.equal(change.after, source.files[change.path] ?? null);
  }
  const paths = edit.changes.map(c => c.path);
  if (first) {
    if (platform !== 'expo') assert.ok(paths.some(p => p.startsWith('web/src/')));
    if (platform !== 'react') assert.ok(paths.some(p => p.startsWith('mobile/src/')));
    if (platform === 'linked') assert.ok(paths.some(p => p.startsWith('core/')));
  } else {
    assert.equal(turns[1].turnId, previous.turnId);
    const actual = [...new Set([...Object.keys(previous.files), ...Object.keys(source.files)])]
      .filter(path => previous.files[path] !== source.files[path]);
    assert.deepEqual(actual.sort(), paths.sort(), 'Changes outside the typed edit journal');
    if (platform === 'linked') assert.ok(paths.every(path => path.startsWith('core/')), 'Only shared rules should change');
  }
  if (platform === 'react') {
    const frame = await currentWeb(page, app, source);
    const heading = frame.getByRole('heading', { name: first ? 'Pantry Notes' : 'Evening Pantry', exact: true });
    await heading.waitFor();
    if (!first) assert.equal(await heading.evaluate(node => getComputedStyle(node).color), 'rgb(102, 51, 153)');
    await addItem(frame);
  } else if (platform === 'linked') await stretch(await currentWeb(page, app, source), first ? 3 : 5);
  else assert.ok(Object.values(source.files).some(text => text.includes(first ? 'Pocket Notes' : 'Pocket Journal')));
  result.evidence.push('Saved turn ' + edit.turnId + ' · ' + source.revision.revisionId);
  return { id, ...source, turnId: edit.turnId };
}

// Reload React between turns. On phone-capable apps wait until both QR
// checks are complete so reload cannot abort an SDK download or Metro lease.
export async function verifyHistory({ page, call }, snapshots) {
  const [{ id, platform }] = snapshots;
  if (snapshots.length !== (platform === 'react' ? 1 : 2)) return;
  await page.reload();
  await page.getByRole('tabpanel', { name: 'Preview' }).waitFor();
  const history = await call('workspace.turns', { id });
  assert.deepEqual(history.map(row => row.turnId), snapshots.toReversed().map(row => row.turnId),
    'Saved edit history changed on reload');
}
