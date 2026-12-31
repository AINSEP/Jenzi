import { expect, test } from 'vitest';
import { savedFileLinks } from '../server/saved-file-links.ts';

test('save results link only changed files still present, with distinct IDs for each reply', () => {
  const snapshot = { files: { 'src/demo.ts': 'text', 'src/other.ts': 'text' }, assets: { 'assets/logo.svg': {} } };
  const workspace = { snapshot, savedFiles: new Map<string, string>() };
  const links = savedFileLinks(workspace, ['src/demo.ts', 'src/removed.ts', 'assets/logo.svg']);
  expect(links.map(link => link.path)).toEqual(['src/demo.ts', 'assets/logo.svg']);
  for (const { href, path } of links) {
    expect(href).toMatch(/^#run-file\/[\w-]+$/);
    expect(href).toBe('#run-file/' + workspace.savedFiles.get(path));
  }
  expect(savedFileLinks(workspace, ['src/demo.ts'])).toEqual([links[0]]);
  expect(workspace.savedFiles.size).toBe(2);
  expect(savedFileLinks({ snapshot }, ['src/demo.ts'])[0]?.href).not.toBe(links[0]?.href);
});
