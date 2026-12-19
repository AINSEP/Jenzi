import { resolve } from 'node:path';

// A Vite setup request crosses a subprocess boundary. Keep it distinct from syntax errors and build failures.
export const starterRequiredExit = 42;

/**
 * The Both web face's import rule, shared by linked-web-build.mjs and its unit test.
 * Returns undefined to let Vite resolve the import, or throws a build error.
 * @param {{ sources: string[], core: string, coreBan?: string, coreBanMessage?: string, allowed: Set<string> }} rule
 * @returns {(name: string, importer: string | undefined) => undefined}
 */
export function linkedImportResolver({ sources, core, coreBan, coreBanMessage = '', allowed }) {
  const platformImport = coreBan ? new RegExp(coreBan) : undefined;
  return (name, importer) => {
    // Vite's and Rollup's virtual modules (\0-prefixed ids) are bundler internals, not the app's imports.
    if (name.startsWith('\0') || !importer || importer.startsWith('\0')) return;
    if (!sources.some((src) => importer.startsWith(src))) return;
    if (platformImport && importer.startsWith(core) && platformImport.test(name)) throw new Error(coreBanMessage.replace('\0', () => name));
    if (allowed.has(packageOf(name)) && !name.includes('\\') && !name.split('/').includes('..')) return;
    if (/^\.{1,2}\//.test(name) && sources.some((src) => resolve(importer, '..', name).startsWith(src))) return;
    throw new Error('Unsupported linked web import: ' + name + '. The web face can import packages in the app\'s package.json ('
      + [...allowed].join(', ') + ') and its own files.');
  };
}

/**
 * The package an import names: lucide-react/icons/x → lucide-react, @scope/pkg/sub → @scope/pkg.
 * @param {string} name
 */
function packageOf(name) {
  return name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
}

/**
 * The packages a linked app's own package.json files list, plus the React runtime Jenzi builds the web face with.
 * Unreadable manifests add nothing.
 * @param {string[]} manifests
 * @returns {Set<string>}
 */
export function manifestPackages(manifests) {
  const names = new Set(['react', 'react-dom']);
  for (const text of manifests) {
    try { for (const name of Object.keys(JSON.parse(text).dependencies ?? {})) names.add(name); } catch { /* not JSON: nothing */ }
  }
  return names;
}
