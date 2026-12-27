import assert from 'node:assert/strict';
import ts from 'typescript';
import { currentWeb, requireScopedTurn, verifyLanding } from './journey.mjs';

const features = new Map([['counter', 'useCounter'], ['step', 'useStep']]);
const sharedPath = feature => 'core/' + feature + '/hooks.ts';

function hookCalls(node, calls = new Set()) {
  // Parse calls as code so comments and unused import declarations cannot prove reuse.
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) calls.add(node.expression.text);
  node.forEachChild(child => { hookCalls(child, calls); });
  return calls;
}

function importsHook(statement, target, hook, calls) {
  if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
  if (statement.moduleSpecifier.text.replace(/\.ts$/, '') !== target) return false;
  // Type-only imports disappear when the screen is bundled.
  if (statement.importClause?.isTypeOnly) return false;
  const names = statement.importClause?.namedBindings;
  return names && ts.isNamedImports(names) && names.elements.some(name =>
    !name.isTypeOnly && (name.propertyName ?? name.name).text === hook && calls.has(name.name.text));
}

function checkSharedImports(files, face, expected) {
  const path = face + '/src/App.tsx';
  const screen = files[path];
  assert.equal(typeof screen, 'string', 'Missing saved screen for ' + face);
  const source = ts.createSourceFile(path, screen, ts.ScriptTarget.Latest, true);
  const calls = hookCalls(source);
  for (const [feature, hook] of expected) {
    assert.match(files[sharedPath(feature)], /\bexport\s/);
    const target = '../../' + sharedPath(feature).slice(0, -3);
    assert.ok(source.statements.some(statement => importsHook(statement, target, hook, calls)),
      'Missing call to shared hook in ' + face + ': ' + hook);
  }
}

function verifyPreservedSources(before, after) {
  // The face tool owns these two manifest changes and the new web files.
  const preserve = files => Object.fromEntries(Object.entries(files).filter(([path]) =>
    path !== 'package.json' && path !== 'jenzi.json' && !path.startsWith('web/')));
  assert.deepEqual(preserve(after), preserve(before), 'Adding Web changed files outside the new face and its manifests');
}

export function verifySharedRevision({ app, files, before, turn, index, revision }) {
  assert.equal(app.platform, 'expo');
  assert.equal(app.id, before?.id ?? app.id, 'The turn must use the original app');
  assert.equal(turn.input.id, before?.id);
  assert.notEqual(revision.revisionId, before?.revision.revisionId);
  assert.deepEqual(app.faces, { mobile: true, web: index === 2 });
  const names = requireScopedTurn(turn, index === 0, { write: index === 2 ? 'apps.add_face' : 'workspace.write_files' });
  assert.equal(names.filter(name => name === 'apps.add_face').length, Number(index === 2));
  checkSharedImports(files, 'mobile', index === 0 ? [['counter', features.get('counter')]] : features);
  // The web turn may add scaffolding and a screen, but both phone and shared source stay byte-for-byte intact.
  if (index === 2) {
    checkSharedImports(files, 'web', features);
    verifyPreservedSources(before.files, files);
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
