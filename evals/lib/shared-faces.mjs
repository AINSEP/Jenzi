import assert from 'node:assert/strict';
import { currentWeb, requireScopedTurn, verifyLanding } from './journey.mjs';

const features = ['counter', 'step'];
const sharedPath = feature => 'core/' + feature + '/hooks.ts';

function checkSharedImports(files, face, expected) {
  const screen = files[face + '/src/App.tsx'];
  assert.equal(typeof screen, 'string', 'Missing saved screen for ' + face);
  for (const feature of expected) {
    assert.match(files[sharedPath(feature)], /\bexport\s/);
    assert.ok(screen.includes('../../' + sharedPath(feature).slice(0, -3)), 'Missing shared hook in ' + face + ': ' + feature);
  }
}

function under(files, prefix) {
  return Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith(prefix)));
}

export function verifySharedRevision({ app, files, before, turn, index, revision }) {
  assert.equal(app.platform, 'expo');
  assert.equal(app.id, before?.id ?? app.id);
  assert.equal(turn.input.id, before?.id);
  assert.notEqual(revision.revisionId, before?.revision.revisionId);
  assert.deepEqual(app.faces, { mobile: true, web: index === 2 });
  const names = requireScopedTurn(turn, index === 0, { write: index === 2 ? 'apps.add_face' : 'workspace.write_files' });
  assert.equal(names.filter(name => name === 'apps.add_face').length, Number(index === 2));
  checkSharedImports(files, 'mobile', index === 0 ? features.slice(0, 1) : features);
  // The web turn may add scaffolding and a screen, but both phone and shared source stay byte-for-byte intact.
  if (index === 2) {
    checkSharedImports(files, 'web', features);
    for (const root of ['core/', 'mobile/']) assert.deepEqual(under(files, root), under(before.files, root));
  }
}

async function verifyWebBehavior(context, app, source) {
  const frame = await currentWeb(context.page, app, source);
  await frame.getByRole('button', { name: 'Add', exact: true }).click();
  await frame.getByText('Total: 1', { exact: true }).waitFor();
  await frame.getByRole('button', { name: 'Use step 2', exact: true }).click();
  await frame.getByRole('button', { name: 'Add', exact: true }).click();
  await frame.getByText('Total: 3', { exact: true }).waitFor();
}

export async function checkpointSharedFaces(context, turn, index, before) {
  const apps = await context.call('apps.list', {});
  assert.equal(apps.length, 1);
  const [app] = apps;
  const source = await context.call('workspace.read_source', { id: app.id });
  verifySharedRevision({ app, ...source, before, turn, index });
  // Follow the first link to scope subsequent turns to this app. Both faces select Web on the final link.
  if (index === 0) await verifyLanding(context, turn, app);
  if (index === 2) {
    await verifyLanding(context, turn, app, app.id);
    await verifyWebBehavior(context, app, source);
  }
  context.result.evidence.push('Shared features · saved revision ' + source.revision.revisionId);
  return { ...source, id: app.id };
}
