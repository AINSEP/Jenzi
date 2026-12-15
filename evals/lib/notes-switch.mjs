import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { templateModulesReady } from '../../features/preview/src/server/linked.ts';
import { expoWebCapture } from '../../features/preview/src/server/expo-web-capture.ts';

const template = fileURLToPath(new URL('../../examples/linked-task-list/', import.meta.url));
const entry = 'mobile/src/App.tsx';

export async function requirePhoneRenderer() {
  assert.ok(await templateModulesReady(template), 'Pocket Notes requires the pinned linked starter dependencies for Expo Web.');
}

// The same label and interaction could be supplied by a plain RN switch. Check the saved JSX binding too.
function usesExpoSwitch(source) {
  const file = ts.createSourceFile(entry, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const names = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== '@expo/ui') continue;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) continue;
    for (const spec of bindings.elements) {
      if (!spec.isTypeOnly && (spec.propertyName ?? spec.name).text === 'Switch') names.add(spec.name.text);
    }
  }
  function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && names.has(node.tagName.text)) {
      const props = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map(prop => [prop.name.text, prop.initializer]));
      const label = props.get('label');
      if ((label?.text ?? label?.expression?.text) === 'Hide archived' && props.get('value') && props.get('onValueChange')) return true;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(file);
}

/** Require the rendered app to filter only archived notes and restore them on the second toggle. */
export async function verifyNotesSwitch(files, phone) {
  assert.ok(usesExpoSwitch(files[entry] ?? ''), 'Missing controlled @expo/ui Switch labeled Hide archived in ' + entry);
  await phone.getByText('Hide archived', { exact: true }).waitFor({ timeout: 10_000 });
  // Expo Web renders a focusable checkbox under the visual track. Space follows its real change handler.
  const control = phone.locator('input[role="switch"][type="checkbox"]');
  assert.equal(await control.count(), 1, 'Expected one Expo switch');
  for (const [step, hidden] of [false, true, false].entries()) {
    if (step > 0) await control.press('Space', { timeout: 3000 });
    assert.equal(await control.isChecked(), hidden, 'Wrong Hide archived state');
    assert.ok(await phone.getByText('Packing list', { exact: true }).isVisible(), 'Packing list must stay visible');
    assert.equal(await phone.getByText('Archived receipt', { exact: true }).isVisible(), !hidden,
      'Archived receipt visibility must follow Hide archived');
  }
}

/** Render saved virtual source with the host SDK in a disposable browser context with no shell bindings. */
export async function checkNotesSwitch({ page, call, result }, id, source) {
  const html = await expoWebCapture({ files: source.files, modules: join(template, 'node_modules'), entry, core: 'core/' });
  const isolated = await page.context().browser().newContext({
    viewport: { width: 390, height: 844 }, offline: true, serviceWorkers: 'block',
  });
  try {
    await isolated.route('**/*', route => route.abort());
    const phone = await isolated.newPage();
    await phone.setContent(html, { timeout: 10_000 });
    await verifyNotesSwitch(source.files, phone);
    const revision = source.revision.revisionId;
    assert.equal((await call('workspace.read_source', { id })).revision.revisionId, revision, 'Phone source changed during interaction');
    result.evidence.push('Expo Web · @expo/ui Switch hid and restored Archived receipt, kept Packing list · ' + revision);
  } finally { await isolated.close(); }
}
