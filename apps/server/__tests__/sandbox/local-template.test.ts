/**
 * A drift detector, not a snapshot.
 *
 * `local-template.ts`'s header makes two claims about Jini's `DEFAULT_VITE_REACT_TEMPLATE` that
 * justify Jenzi carrying its own copy at all — that it sets `hmr: false`, and that it ships
 * `vite --host`. Both are read out of Jini's real source here rather than trusted, because a
 * comment asserting something about another repo's file is exactly the kind of claim that goes
 * stale silently. The parity assertions do the other half: if Jini changes a file this template
 * was supposed to mirror byte-for-byte, this fails and someone decides deliberately.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { LOCAL_VITE_REACT_TEMPLATE } from '../../src/sandbox/local-template.ts';

/** Walks up from a resolved entry point to the directory holding the package's own manifest. */
function packageRootOf(specifier: string): string {
  let dir = path.dirname(createRequire(import.meta.url).resolve(specifier));
  for (let i = 0; i < 8; i += 1) {
    const manifest = path.join(dir, 'package.json');
    try {
      if (JSON.parse(readFileSync(manifest, 'utf8')).name === '@jini-ai/sandbox') return dir;
    } catch {
      /* Not this level. */
    }
    dir = path.dirname(dir);
  }
  throw new Error('could not locate the @jini-ai/sandbox package root');
}

const jiniTemplateSource = readFileSync(
  path.join(packageRootOf('@jini-ai/sandbox/core'), 'src/e2b/default-vite-react-template.ts'),
  'utf8',
);

const byPath = new Map(LOCAL_VITE_REACT_TEMPLATE.map((file) => [file.path, String(file.content)]));

describe("the claims local-template.ts makes about Jini's template", () => {
  it('Jini disables HMR — the reason Stage 5a cannot copy it verbatim', () => {
    expect(jiniTemplateSource).toContain('hmr: false');
  });

  it("Jini's dev script binds every interface with `vite --host`", () => {
    expect(jiniTemplateSource).toContain('"dev": "vite --host"');
  });

  it('Jini allow-lists E2B forwarded hosts', () => {
    expect(jiniTemplateSource).toContain('allowedHosts');
  });
});

describe('the local template', () => {
  it('mounts the same eight files, in the same order', () => {
    expect(LOCAL_VITE_REACT_TEMPLATE.map((file) => file.path)).toEqual([
      'package.json',
      'vite.config.js',
      'tailwind.config.cjs',
      'postcss.config.js',
      'index.html',
      'src/main.jsx',
      'src/App.jsx',
      'src/index.css',
    ]);
  });

  it('leaves HMR on, binds loopback, and takes its port from the environment', () => {
    const viteConfig = byPath.get('vite.config.js') ?? '';
    expect(viteConfig).not.toContain('hmr');
    expect(viteConfig).toContain("host: '127.0.0.1'");
    expect(viteConfig).toContain('Number(process.env.PORT)');
    // Without strictPort, Vite would silently move to another port and `getPreview` would report
    // a timeout for a dev server that started fine.
    expect(viteConfig).toContain('strictPort: true');
  });

  it('does not bind every interface', () => {
    expect(byPath.get('package.json') ?? '').toContain('"dev": "vite"');
    expect(byPath.get('package.json') ?? '').not.toContain('--host');
  });

  it('loads the tailwind config as CommonJS, sidestepping a jiti caching bug in ESM configs', () => {
    // See TAILWIND_CONFIG's doc in local-template.ts: under this template's "type": "module",
    // an ESM `tailwind.config.js` gets loaded through jiti, which never re-reads a changed file
    // for the life of the dev server process. `.cjs` + `module.exports` keeps `require()` on the
    // plain, correctly-invalidating path instead.
    const tailwindConfig = byPath.get('tailwind.config.cjs') ?? '';
    expect(tailwindConfig).toContain('module.exports = {');
    expect(tailwindConfig).not.toContain('export default');
  });

  it('keeps the same tailwind config body as Jini, aside from the .cjs export syntax', () => {
    // Same drift-detection intent as the byte-identical checks below: if Jini's real template
    // changes `content`/`theme`/`plugins`, this should fail rather than silently diverge. Only
    // the export syntax is normalized first, since that line is this file's one deliberate diff.
    const tailwindConfig = (byPath.get('tailwind.config.cjs') ?? '').replace(
      'module.exports = {',
      'export default {',
    );
    expect(jiniTemplateSource).toContain(tailwindConfig.trimEnd());
  });

  it.each(['postcss.config.js', 'index.html', 'src/main.jsx', 'src/App.jsx', 'src/index.css'])(
    'keeps %s byte-identical to Jini\'s',
    (filePath) => {
      // Each of Jini's file constants is a template literal; the local copy must appear verbatim
      // inside Jini's source for the two to be the same bytes.
      expect(jiniTemplateSource).toContain((byPath.get(filePath) ?? '').trimEnd());
    },
  );

  it('keeps the same dependency set as Jini so both adapters build the same project', () => {
    const local = byPath.get('package.json') ?? '';
    for (const dependency of ['react', 'react-dom', '@vitejs/plugin-react', 'vite', 'tailwindcss', 'postcss', 'autoprefixer']) {
      expect(local).toContain(`"${dependency}"`);
      expect(jiniTemplateSource).toContain(`"${dependency}"`);
    }
  });
});
