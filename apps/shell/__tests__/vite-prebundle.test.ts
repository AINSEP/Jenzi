import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const repo = join(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

// Vite finds the canvas engine only when Design opens. Unless the dev server lists it up front, that
// starts a second optimizer generation with its own React, and the page fails with "Invalid hook call".
test('every canvas module the browser imports is pre-bundled by the dev server', () => {
  const start = readFileSync(join(repo, 'apps/shell/server/start.mjs'), 'utf8');
  const include = new Set([...start.slice(start.indexOf('optimizeDeps')).matchAll(/'([^']+)'/g)].map(match => match[1]));
  const browser = readdirSync(join(repo, 'features'))
    .flatMap(feature => { try { return sources(join(repo, 'features', feature, 'src/react')); } catch { return []; } })
    .concat(sources(join(repo, 'apps/shell/src')));
  const imported = new Set(browser.flatMap(file => [...readFileSync(file, 'utf8')
    .matchAll(/^import\s+(?!type\s)[^;]*?\sfrom\s+'((?:@jini-ai\/canvas|@excalidraw\/excalidraw)[^']*)'/gm)]
    .map(match => match[1]).filter(specifier => !specifier.endsWith('.css'))));
  expect([...imported].filter(specifier => !include.has(specifier)).sort()).toEqual([]);
});

// The dev server runs with hmr:false, so a tab cannot be told to reload when Vite re-optimizes. Any
// package the Design page imports that is missing from the list is found only when Design opens,
// which builds a new optimizer generation (with its own React) under a tab that already loaded the old one.
test('every package the Design page imports is pre-bundled, including dynamic imports', () => {
  const start = readFileSync(join(repo, 'apps/shell/server/start.mjs'), 'utf8');
  const include = new Set([...start.slice(start.indexOf('optimizeDeps')).matchAll(/'([^']+)'/g)]
    .map(match => match[1].replace(/^@jenzi\/design > /, '')));
  const imported = new Set(sources(join(repo, 'features/design/src/react')).flatMap(file => [...readFileSync(file, 'utf8')
    .matchAll(/^import\s+(?!type\s)[^;]*?\sfrom\s+'([^'.][^']*)'|\bimport\('([^'.][^']*)'\)/gm)]
    .map(match => match[1] ?? match[2])
    .filter(specifier => !/^(react|react-dom)(\/|$)/.test(specifier) && !specifier.startsWith('@jenzi/') && !specifier.endsWith('.css'))));
  expect([...imported].filter(specifier => !include.has(specifier)).sort()).toEqual([]);
});
