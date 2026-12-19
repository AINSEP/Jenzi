import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// Item 9 moves chat's remaining state out; until then its main view is the only exception.
const allowed = new Set(['features/chat/src/react/index.tsx']);
const reactHooks = /\buse(?:State|Effect|Reducer|Ref|Memo|Callback)\b/g;

function isHooksFile(name: string) {
  return /(^|\.)hooks\.tsx?$/.test(name);
}

function list(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? list(path) : [path];
  });
}

function views() {
  const files = list(join(root, 'apps', 'shell', 'src'));
  for (const entry of readdirSync(join(root, 'features'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, 'features', entry.name, 'src', 'react');
    if (existsSync(dir)) files.push(...readdirSync(dir).filter(name => name.endsWith('.tsx')).map(name => join(dir, name)));
  }
  return files.filter(path => path.endsWith('.tsx'));
}

/** Match a hook call even when its generic type arguments contain function types. */
function directHookCalls(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const calls: string[] = [];
  for (const match of code.matchAll(reactHooks)) {
    let index = (match.index ?? 0) + match[0].length;
    while (/\s/.test(code[index] ?? '')) index += 1;
    if (code[index] === '<') {
      let depth = 0;
      for (; index < code.length; index += 1) {
        if (code[index] === '<') depth += 1;
        else if (code[index] === '>' && code[index - 1] !== '=') {
          depth -= 1;
          if (depth === 0) { index += 1; break; }
        }
      }
      while (/\s/.test(code[index] ?? '')) index += 1;
    }
    if (code[index] === '(') calls.push(match[0]);
  }
  return calls;
}

test('React state lives in feature hooks, not .tsx views', () => {
  const offenders = views().flatMap(path => {
    const name = relative(root, path).split(sep).join('/');
    if (allowed.has(name) || isHooksFile(basename(path))) return [];
    const calls = [...new Set(directHookCalls(readFileSync(path, 'utf8')))];
    return calls.length ? [`${name}: ${calls.join(', ')}`] : [];
  });
  assert.deepEqual(offenders, []);
});
