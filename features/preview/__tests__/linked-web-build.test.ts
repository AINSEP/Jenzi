import { describe, expect, it } from 'vitest';
import { coreImportError, corePlatformImport } from '../src/server/core-boundary.ts';
import { linkedCssEscape, linkedWebBuildArgs } from '../src/server/linked.ts';
import { linkedImportResolver, manifestPackages } from '../src/server/linked-web-imports.mjs';

// CI run 48711689644: a Both app's Web face could not build at all, because the core/ ban's message went to the
// builder through argv with a NUL placeholder, and Node refuses NUL bytes in child-process arguments.
describe('the Both web build', () => {
  it('passes the builder only arguments a child process accepts', () => {
    const args = linkedWebBuildArgs({ stage: '/stage', outDir: '/stage/web-dist', base: '/app/key/', api: 'http://127.0.0.1:5414/t',
      previewErrorScript: 'void 0', web: 'web', core: 'core', extraImports: 'lucide-react' });
    for (const [index, arg] of args.entries()) {
      expect(typeof arg, `args[${index}]`).toBe('string');
      expect(arg.includes('\0'), `args[${index}] has a NUL byte`).toBe(false);
    }
  });

  const resolve = linkedImportResolver({
    sources: ['/stage/web/src/', '/stage/core/'], core: '/stage/core/',
    coreBan: corePlatformImport.source, coreBanMessage: coreImportError('\0'), allowed: new Set(['react', 'react-dom/client']),
  });

  it('leaves bundler virtual ids alone, from core/ and from the web face', () => {
    for (const importer of ['/stage/core/logic.ts', '/stage/web/src/App.tsx']) {
      expect(resolve('\0vite/preload-helper.js', importer)).toBeUndefined();
      expect(resolve('\0commonjsHelpers.js', importer)).toBeUndefined();
    }
    expect(resolve('react-dom/client', '\0virtual:entry')).toBeUndefined();
  });

  it('still refuses a platform import from core/, naming it', () => {
    expect(() => resolve('react-dom/client', '/stage/core/logic.ts')).toThrow(coreImportError('react-dom/client'));
    expect(() => resolve('left-pad', '/stage/web/src/App.tsx')).toThrow(/Unsupported linked web import: left-pad/);
    expect(resolve('react', '/stage/web/src/App.tsx')).toBeUndefined();
    expect(resolve('./ports.ts', '/stage/core/logic.ts')).toBeUndefined();
  });

  // Owner 2026-12-16: the app's own package.json decides, not a hand list. Any package it lists, and its sub-paths, may
  // be imported; Vite reports a package that is not installed.
  it('allows every package the app\'s package.json lists, with sub-paths', () => {
    const fromManifest = linkedImportResolver({ sources: ['/stage/web/src/'], core: '/stage/core/',
      allowed: manifestPackages(['{"dependencies":{"lucide-react":"1","@jini-ai/ui":"1"}}', '{"dependencies":{"date-fns":"4"}}', '{']) });
    for (const name of ['lucide-react', 'lucide-react/icons/x', '@jini-ai/ui/theme', 'date-fns/format', 'react', 'react-dom/client']) {
      expect(fromManifest(name, '/stage/web/src/App.tsx'), name).toBeUndefined();
    }
    expect(() => fromManifest('left-pad', '/stage/web/src/App.tsx')).toThrow(/Unsupported linked web import: left-pad.*package\.json/);
  });

  // Owner 2026-12-16: stylesheets may @import packages and their own files and use web URLs. Only a path that leaves
  // the app is refused, because Vite would copy that host file into the build.
  it('lets linked CSS import packages, its own files and web URLs, and refuses only paths that leave the app', () => {
    const app = { 'web/src/theme.css': '', 'web/src/fonts/inter.css': '', 'web/src/App.tsx': '' };
    for (const css of ["@import 'lucide-react/dist/style.css';", '@import "./theme.css";', "@import url('./fonts/inter.css');",
      'a { background: url(https://example.com/x.png) }', 'a { background: url("data:image/svg+xml,<svg/>") }', 'a { mask: url(#m) }']) {
      expect(linkedCssEscape({ ...app, 'web/src/index.css': css }), css).toBeUndefined();
    }
    for (const [css, target] of [['a { background: url(../../../../etc/passwd) }', '../../../../etc/passwd'],
      ["@import '/etc/hosts';", '/etc/hosts'], ['a { background: url(file:///etc/passwd) }', 'file:///etc/passwd'],
      ["@import '../../outside.css';", '../../outside.css']]) {
      expect(linkedCssEscape({ ...app, 'web/src/index.css': css }), css).toBe(target);
    }
  });

  it('checks nested CSS functions, skips comments and refuses incomplete files', () => {
    const scan = (css: string) => linkedCssEscape({ 'web/src/main.css': css });
    expect(scan('/* @import "./unused.css"; */')).toBeUndefined();
    expect(scan('@import/**/"./missing.css";')).toBe('./missing.css');
    expect(scan('a { background: image-set(url("./missing.png") 1x) }')).toBe('./missing.png');
    expect(scan('a { color: red')).toBe('web/src/main.css');
  });

  const savedPictures = { 'web/assets/café logo.svg': '', 'web/assets/photo.jpg': '' };
  it.each(['../assets/caf%C3%A9%20logo.svg', '/web/assets/photo.jpg?v=2', '/web/assets/caf%C3%A9%20logo.svg#logo'])(
    'accepts the saved asset %s', target => {
      expect(linkedCssEscape({ ...savedPictures, 'web/src/main.css': `a { background: url("${target}") }` })).toBeUndefined();
    },
  );

  it('refuses encoded and root-relative references outside the app', () => {
    for (const target of ['../../../outside.jpg', '..%2F..%2F..%2Foutside.jpg', '/web/assets/../../../outside.jpg',
      '/web/assets/missing.jpg', '%2Foutside.jpg', '../assets/%5Coutside.jpg', 'file:///outside.jpg']) {
      expect(linkedCssEscape({ ...savedPictures, 'web/src/main.css': `a { background: url("${target}") }` }), target).toBe(target);
    }
  });
});
