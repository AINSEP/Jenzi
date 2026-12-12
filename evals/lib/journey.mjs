import assert from 'node:assert/strict';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';

export function requireScopedTurn(turn, creating) {
  const tools = turn.runs.flatMap(run => run.tools);
  const names = tools.filter(tool => !tool.is_error).map(tool => tool.name);
  const native = /^(?:bash|shell|exec_command|command_execution|apply_patch|write|edit|multiedit|file_change|unified_exec|write_stdin)$/i;
  for (const { name } of tools) assert.ok(!native.test(name), 'Unexpected native tool ' + name);
  for (const { data } of turn.events) {
    if (data?.kind === 'tool_use') assert.ok(!native.test(data.name) && !data.input?.command, 'Unexpected native command');
  }
  for (const tool of creating ? ['apps.create', 'workspace.write_files', 'workspace.build', 'apps.open'] : ['workspace.write_files']) {
    assert.ok(names.includes(tool), 'No successful delegated ' + tool);
  }
  assert.equal(names.filter(name => name === 'apps.create').length, Number(creating));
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

export async function verifyLanding({ page, result }, turn, { id, platform }) {
  assert.equal(turn.input.id, undefined);
  const route = '/workspace?app=' + id + '&tab=preview' + (platform === 'expo' ? '&phone=1' : '');
  assert.ok(turn.events.some(e => e.kind === 'window' && e.data.type === 'navigate' && e.data.route === route), 'Missing agent landing');
  await page.waitForURL(url => url.pathname + url.search === route);
  result.evidence.push('Agent landed on ' + route);
  await page.getByRole('tabpanel', { name: 'Preview' }).waitFor();
  if (platform === 'linked') assert.equal(await page.getByRole('tab', { name: 'Web', exact: true }).getAttribute('aria-selected'), 'true');
}

// Observe the actual navigation before any fixture reload or face switch.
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
