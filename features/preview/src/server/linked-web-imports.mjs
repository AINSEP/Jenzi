import { resolve } from 'node:path';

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
    if (allowed.has(name)) return;
    if (/^\.{1,2}\//.test(name) && sources.some((src) => resolve(importer, '..', name).startsWith(src))) return;
    throw new Error('Unsupported linked web import: ' + name + '. The web face can import ' + [...allowed].join(', ') + ' and its own files.');
  };
}
