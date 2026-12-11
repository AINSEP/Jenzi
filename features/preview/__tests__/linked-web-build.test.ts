import { describe, expect, it } from 'vitest';
import { coreImportError, corePlatformImport } from '../src/server/core-boundary.ts';
import { linkedWebBuildArgs } from '../src/server/linked.ts';
import { linkedImportResolver } from '../src/server/linked-web-imports.mjs';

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
});
