import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// Item 9 moves chat's remaining state out; until then its main view is the only exception.
const allowed = new Set(['features/chat/src/react/index.tsx']);
const reactHooks = new Set(['useState', 'useEffect', 'useReducer', 'useRef', 'useMemo', 'useCallback']);

function isHooksFile(name: string) {
  return /(^|\.)hooks\.tsx?$/.test(name);
}

function list(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? list(path) : [path];
  });
}

function views(root: string) {
  const files = list(join(root, 'apps', 'shell', 'src'));
  for (const entry of readdirSync(join(root, 'features'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, 'features', entry.name, 'src', 'react');
    if (existsSync(dir)) files.push(...list(dir));
  }
  return files.filter(path => path.endsWith('.tsx'));
}

function reactImport(node: ts.Node) {
  while (!ts.isImportDeclaration(node) && node.parent) node = node.parent;
  return ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
    && node.moduleSpecifier.text === 'react';
}

function namedReactHook(callee: ts.Identifier, checker: ts.TypeChecker) {
  const binding = checker.getSymbolAtLocation(callee)?.declarations?.[0];
  if (!binding || !ts.isImportSpecifier(binding) || !reactImport(binding)) return;
  return (binding.propertyName ?? binding.name).text;
}

function memberReactHook(callee: ts.PropertyAccessExpression, checker: ts.TypeChecker) {
  const binding = checker.getSymbolAtLocation(callee.expression)?.declarations?.[0];
  if (!binding || !reactImport(binding)) return;
  if (ts.isNamespaceImport(binding) || ts.isImportClause(binding)) return callee.name.text;
}

function calledReactHook(callee: ts.Expression, checker: ts.TypeChecker) {
  if (ts.isIdentifier(callee)) return namedReactHook(callee, checker);
  if (ts.isPropertyAccessExpression(callee)) return memberReactHook(callee, checker);
}

function directHookCalls(source: string) {
  const file = ts.createSourceFile('view.tsx', source, ts.ScriptTarget.Latest, true);
  // The guard only needs local bindings, so it can inspect views without loading dependencies.
  const options = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === file.fileName ? file : undefined;
  const checker = ts.createProgram([file.fileName], options, host).getTypeChecker();
  const calls: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const hook = calledReactHook(node.expression, checker);
      if (hook && reactHooks.has(hook)) calls.push(hook);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return calls;
}

function viewOffenders(root: string) {
  return views(root).flatMap(path => {
    const name = relative(root, path).split(sep).join('/');
    if (allowed.has(name) || isHooksFile(basename(path))) return [];
    const calls = [...new Set(directHookCalls(readFileSync(path, 'utf8')))];
    return calls.length ? [`${name}: ${calls.join(', ')}`] : [];
  });
}

test('React state lives in feature hooks, not .tsx views', () => {
  assert.deepEqual(viewOffenders(root), []);
});

test('the view guard scans nested feature views', (context) => {
  const fixture = mkdtempSync(join(tmpdir(), 'jenzi-view-guard-'));
  context.onTestFinished(() => rmSync(fixture, { recursive: true, force: true }));
  const view = 'features/example/src/react/nested/view.tsx';
  mkdirSync(join(fixture, 'apps/shell/src'), { recursive: true });
  mkdirSync(join(fixture, 'features/example/src/react/nested'), { recursive: true });
  writeFileSync(join(fixture, view), "import { useState } from 'react'; useState(0);");
  assert.deepEqual(viewOffenders(fixture), [`${view}: useState`]);
});

test('the view guard recognizes React import aliases', () => {
  assert.deepEqual(directHookCalls(`
    import React, { useState as state } from 'react';
    import * as ReactHooks from 'react';
    state(0);
    React.useEffect(() => {});
    ReactHooks.useRef(null);
  `), ['useState', 'useEffect', 'useRef']);
});

test('the view guard ignores text and calls to unrelated bindings', () => {
  assert.deepEqual(directHookCalls(`
    import { useState, useMemo as memo } from 'react';
    import { useEffect } from './local';
    const example = "useState(0)";
    // useState(0);
    /* useState(0); */
    useEffect();
    function render(memo: () => void) { memo(); }
  `), []);
});
